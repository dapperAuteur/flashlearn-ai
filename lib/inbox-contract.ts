import type { InboxSubmission } from '@/lib/inbox-sender';

/**
 * The WitUS Inbox's rules for a submission's top-level fields, copied from its
 * ingest schema (witus-inbox `app/api/ingest/route.ts`, read on origin/main
 * 2026-12-09, witus plan 46):
 *
 *   form_type:       z.string().min(1).max(120)
 *   submitter_email: z.string().email().max(255).optional()
 *   submitter_name:  z.string().min(1).max(255).optional()
 *   priority:        z.enum(['normal', 'high']).default('normal')
 *   payload:         z.record(z.string(), z.unknown())
 *
 * A missing name or email is fine. An empty name, or an email the schema
 * refuses, fails it, and the Inbox answers 400 to the WHOLE submission. In
 * FlashLearn the name comes from the user record, and registration used to
 * store it untrimmed and uncapped, so a two-space name or a 300-character one
 * could reach a mirror.
 *
 * Pure, so it can be unit-tested. `sendToInbox` applies it to every
 * submission, so no caller can send a shape the Inbox throws away.
 */

export const INBOX_FORM_TYPE_MAX = 120;
export const INBOX_EMAIL_MAX = 255;
export const INBOX_NAME_MAX = 255;

/**
 * zod 4.3.6's `regexes.email`, character for character (the version the
 * Inbox's package-lock pins; `z.string().email()` uses it by default). Copied
 * rather than taken from this app's own zod, which is version 3, so a zod
 * upgrade here cannot move it. `__tests__/lib/inbox-contract.test.ts` holds it
 * to the source and to answers taken from the Inbox's own zod.
 */
export const INBOX_EMAIL_PATTERN =
  /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;

/** True when the Inbox would take `address` as `submitter_email` exactly as given. */
export function isInboxEmail(address: string): boolean {
  return address.length <= INBOX_EMAIL_MAX && INBOX_EMAIL_PATTERN.test(address);
}

/**
 * Fit a submission to the Inbox's schema, right before it is signed. A name or
 * email is trimmed; a blank one is left out instead of sent; a long name is cut
 * to 255 and the form type to 120; an email the Inbox would refuse is left out;
 * the priority is `normal` unless it is exactly `high`. Nothing else changes.
 */
export function toInboxContract(submission: InboxSubmission): InboxSubmission {
  const { submitter_email: rawEmail, submitter_name: rawName, ...rest } = submission;
  const shaped: InboxSubmission = {
    ...rest,
    form_type: String(submission.form_type).trim().slice(0, INBOX_FORM_TYPE_MAX),
    priority: submission.priority === 'high' ? 'high' : 'normal',
  };

  const email = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  if (email && isInboxEmail(email)) shaped.submitter_email = email;

  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (name) shaped.submitter_name = capLength(name, INBOX_NAME_MAX);

  return shaped;
}

/** Cut to `max` UTF-16 units (zod counts `.length`) without splitting an emoji's surrogate pair. */
function capLength(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}
