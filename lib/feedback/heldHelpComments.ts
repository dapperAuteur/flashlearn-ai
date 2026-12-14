import { HelpArticleComment } from '@/models/HelpArticleComment';

/** A comment still `pending` after this long was never answered (the function stopped). */
const PENDING_GRACE_MS = 10 * 60 * 1000;
const HELD_COMMENTS_LIMIT = 50;

/**
 * Reader comments the WitUS Inbox did not take, newest first: refused, failed,
 * not configured, or pending past the grace period. A sent comment is worked in
 * the Inbox and is not listed here, so there is still one queue in the normal
 * case; this list is the copy FlashLearn keeps for when the Inbox said no.
 */
export async function heldHelpComments(now: Date = new Date()) {
  return HelpArticleComment.find({
    $or: [
      { inboxStatus: { $in: ['refused', 'failed', 'not_configured'] } },
      { inboxStatus: 'pending', createdAt: { $lt: new Date(now.getTime() - PENDING_GRACE_MS) } },
    ],
  })
    .sort({ createdAt: -1 })
    .limit(HELD_COMMENTS_LIMIT)
    .select('articleSlug articleTitle comment inboxStatus inboxHttpStatus createdAt')
    .lean();
}
