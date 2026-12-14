import { after } from 'next/server';
import { sendToInbox } from '@/lib/inbox-sender';
import { Logger, LogContext } from '@/lib/logging/logger';
import { HelpArticleComment, type HelpCommentInboxStatus } from '@/models/HelpArticleComment';

/**
 * Send a "this article did not help, and here is why" note to the WitUS Inbox
 * (→ Triage), the same place the in-app feedback widget lands.
 *
 * Separate from `lib/feedback/inbox-mirror.ts` because that one mirrors a
 * Conversation, which requires a signed-in user. Help articles are public, and
 * the reader who most needs to tell you an article is wrong is usually the one
 * who has not signed up yet. There is no conversation to mirror, so there is no
 * conversation id in the payload; the article slug is the thread instead.
 *
 * Same `after()` discipline as the other senders: a bare floating promise is
 * killed when the serverless function freezes after the response, which is how
 * submissions were being dropped on Vercel while working in local dev. Never
 * throws. A down or unconfigured Inbox must not cost the reader their comment.
 *
 * Since 2026-12-09 (witus plan 46) the route saves the comment as a
 * `HelpArticleComment` first and passes its id here, so the Inbox is a copy,
 * not the only one. The Inbox's answer is written back onto that row: `sent`,
 * `refused` (a 4xx, the same on a resend), `failed` (no answer or a 5xx) or
 * `not_configured`. The admin help page lists every comment that is not `sent`.
 */
const FORM_TYPE = 'flash-help-feedback';

interface HelpFeedbackArgs {
  slug: string;
  title: string;
  comment: string;
  /** The saved `HelpArticleComment`, so the Inbox's answer can be recorded on it. */
  commentId?: string | null;
  /** Present only when the reader happened to be signed in. */
  submitterEmail?: string | null;
  submitterName?: string | null;
}

/** A 4xx is the Inbox reading the request and saying no; 408 and 429 mean "not now". */
export function inboxOutcome(httpStatus: number): HelpCommentInboxStatus {
  if (httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408 && httpStatus !== 429) {
    return 'refused';
  }
  return 'failed';
}

async function recordOutcome(
  commentId: string | null | undefined,
  inboxStatus: HelpCommentInboxStatus,
  extra: { inboxHttpStatus?: number; inboxId?: string } = {},
): Promise<void> {
  if (!commentId) return;
  try {
    await HelpArticleComment.updateOne({ _id: commentId }, { $set: { inboxStatus, ...extra } });
  } catch (err) {
    Logger.error(LogContext.SYSTEM, 'Help feedback outcome not recorded', {
      metadata: {
        form_type: FORM_TYPE,
        comment_id: commentId,
        err: err instanceof Error ? err.name : 'UnknownError',
      },
    });
  }
}

export function mirrorHelpFeedbackToInbox(args: HelpFeedbackArgs): void {
  const inboxUrl = process.env.INBOX_INGEST_URL;
  const sourceSlug = process.env.INBOX_SOURCE_SLUG;
  const hmacSecret = process.env.INBOX_INGEST_SECRET;

  // A silent skip is indistinguishable from a silent failure, and that
  // ambiguity is what made a dropped submission hard to diagnose last time.
  if (!inboxUrl || !sourceSlug || !hmacSecret) {
    Logger.warning(LogContext.SYSTEM, 'Help feedback mirror skipped: not configured', {
      metadata: {
        hasUrl: Boolean(inboxUrl),
        hasSourceSlug: Boolean(sourceSlug),
        hasSecret: Boolean(hmacSecret),
      },
    });
    // The comment is saved; say on it why it went nowhere else.
    after(() => recordOutcome(args.commentId, 'not_configured'));
    return;
  }

  const baseUrl = process.env.NEXTAUTH_URL || 'https://flashlearnai.witus.online';

  after(async () => {
    try {
      const result = await sendToInbox({
        inboxUrl,
        sourceSlug,
        hmacSecret,
        // `sendToInbox` trims these and leaves out a blank or unacceptable one
        // (`lib/inbox-contract.ts`), so a signed-in reader's odd name cannot
        // cost the comment a 400.
        submission: {
          form_type: FORM_TYPE,
          priority: 'normal',
          submitter_email: args.submitterEmail ?? undefined,
          submitter_name: args.submitterName ?? undefined,
          payload: {
            kind: 'new',
            type: 'help-article',
            subject: `Help article not helpful: ${args.title}`,
            message: args.comment,
            article_slug: args.slug,
            app: 'flashlearnai',
            // Link to the article itself. Triage needs to read what the
            // reader read, not a list of every article.
            url: `${baseUrl}/help/${args.slug}`,
          },
        },
      });

      if (result.ok) {
        await recordOutcome(args.commentId, 'sent', {
          inboxHttpStatus: result.status,
          ...(result.id ? { inboxId: result.id.slice(0, 64) } : {}),
        });
        return;
      }
      // Source, form type and status only. Never the body, the secret, or the
      // reader's email or name. The comment itself stays on its saved row.
      Logger.error(LogContext.SYSTEM, 'Help feedback rejected by Inbox', {
        metadata: {
          source: sourceSlug,
          form_type: FORM_TYPE,
          http_status: result.status,
          article_slug: args.slug,
          comment_id: args.commentId ?? null,
        },
      });
      await recordOutcome(args.commentId, inboxOutcome(result.status), {
        inboxHttpStatus: result.status,
      });
    } catch (err) {
      Logger.error(LogContext.SYSTEM, 'Help feedback request failed', {
        metadata: {
          source: sourceSlug,
          form_type: FORM_TYPE,
          article_slug: args.slug,
          comment_id: args.commentId ?? null,
          err: err instanceof Error ? err.name : 'UnknownError',
        },
      });
      await recordOutcome(args.commentId, 'failed');
    }
  });
}
