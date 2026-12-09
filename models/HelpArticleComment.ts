import mongoose, { Document, Schema, Types } from 'mongoose';

/**
 * A comment a reader left after answering No to "Was this article helpful?".
 *
 * Saved before it is sent to the WitUS Inbox, so FlashLearn keeps a copy of
 * its own. Before 2026-12-09 the Inbox was the only copy: when the Inbox
 * refused the submission (a 400 for a name its schema would not take) or was
 * down, the comment was gone (witus plan 46). The Inbox is still where comments
 * are worked; the admin help page lists only the ones the Inbox did not take.
 *
 * No email or name is stored here. A signed-in reader is a `userId`; the user
 * record holds the rest.
 */

export const HELP_COMMENT_MAX = 2000;

/**
 * pending: saved, not answered yet. sent: the Inbox took it. refused: the
 * Inbox answered 4xx, which would be the same on a resend. failed: no answer,
 * or a 5xx. not_configured: the three INBOX_ variables are not all set.
 */
export const HELP_COMMENT_INBOX_STATUSES = [
  'pending',
  'sent',
  'refused',
  'failed',
  'not_configured',
] as const;
export type HelpCommentInboxStatus = (typeof HELP_COMMENT_INBOX_STATUSES)[number];

export interface IHelpArticleComment extends Document {
  articleSlug: string;
  articleTitle: string;
  comment: string;
  userId?: Types.ObjectId;
  inboxStatus: HelpCommentInboxStatus;
  inboxHttpStatus?: number;
  inboxId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const HelpArticleCommentSchema = new Schema<IHelpArticleComment>(
  {
    articleSlug: { type: String, required: true, trim: true, lowercase: true },
    articleTitle: { type: String, required: true, trim: true },
    comment: { type: String, required: true, trim: true, maxlength: HELP_COMMENT_MAX },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    inboxStatus: {
      type: String,
      enum: HELP_COMMENT_INBOX_STATUSES,
      default: 'pending',
      required: true,
    },
    inboxHttpStatus: { type: Number },
    inboxId: { type: String, maxlength: 64 },
  },
  { timestamps: true },
);

// The admin help page asks for "the comments the Inbox did not take, newest first".
HelpArticleCommentSchema.index({ inboxStatus: 1, createdAt: -1 });

export const HelpArticleComment =
  mongoose.models.HelpArticleComment ||
  mongoose.model<IHelpArticleComment>('HelpArticleComment', HelpArticleCommentSchema);
