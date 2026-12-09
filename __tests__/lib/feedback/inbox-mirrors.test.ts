/**
 * @jest-environment node
 *
 * The two Inbox mirrors after witus plan 46 (2026-12-09): what they put on the
 * wire, what they log when the Inbox refuses, and, for help article comments,
 * that the saved copy records the Inbox's answer so a refusal no longer loses
 * the comment.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const mockPending: Promise<unknown>[] = [];
jest.mock('next/server', () => ({
  ...jest.requireActual('next/server'),
  after: (fn: () => unknown) => {
    mockPending.push(Promise.resolve().then(fn));
  },
}));
jest.mock('../../../lib/logging/logger', () => ({
  Logger: { info: jest.fn(), warning: jest.fn(), error: jest.fn(async () => null) },
  LogContext: { SYSTEM: 'system' },
}));
const mockLogger = jest.requireMock('../../../lib/logging/logger').Logger as {
  info: jest.Mock;
  warning: jest.Mock;
  error: jest.Mock;
};

import { mirrorFeedbackToInbox } from '@/lib/feedback/inbox-mirror';
import { inboxOutcome, mirrorHelpFeedbackToInbox } from '@/lib/feedback/helpArticleFeedback';
import { heldHelpComments } from '@/lib/feedback/heldHelpComments';
import { HelpArticleComment } from '@/models/HelpArticleComment';

const SECRET = 'test-only-secret-0123456789abcdef0123';
const EMAIL = 'ada@example.com';
const NAME = 'Ada Lovelace';

let mongod: MongoMemoryServer;
const realFetch = global.fetch;
let answer: { status: number; body: unknown } = { status: 200, body: { ok: true, id: 'inbox-1' } };
let bodies: any[] = [];

async function settle() {
  while (mockPending.length) await mockPending.shift();
}

function everythingLogged(): string {
  return JSON.stringify([
    ...mockLogger.info.mock.calls,
    ...mockLogger.warning.mock.calls,
    ...mockLogger.error.mock.calls,
  ]);
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
}, 60_000);

afterAll(async () => {
  global.fetch = realFetch;
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await HelpArticleComment.deleteMany({});
  process.env.INBOX_INGEST_URL = 'https://inbox.example.test/api/ingest';
  process.env.INBOX_SOURCE_SLUG = 'flashlearn-ai';
  process.env.INBOX_INGEST_SECRET = SECRET;
  answer = { status: 200, body: { ok: true, id: 'inbox-1' } };
  bodies = [];
  mockLogger.info.mockClear();
  mockLogger.warning.mockClear();
  mockLogger.error.mockClear();
  global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  }) as unknown as typeof fetch;
});

describe('conversation mirror', () => {
  const mirror = (submitterName: string | null) =>
    mirrorFeedbackToInbox({
      type: 'bug',
      subject: 'Cards flip twice',
      message: 'Tapping a card flips it twice.',
      conversationId: 'conv-1',
      submitterEmail: EMAIL,
      submitterName,
    });

  it('leaves out a whitespace-only name instead of sending it', async () => {
    mirror('  ');
    await settle();
    expect(bodies[0]).not.toHaveProperty('submitter_name');
    expect(bodies[0].submitter_email).toBe(EMAIL);
  });

  it('caps a name over 255 characters, which the Inbox would refuse', async () => {
    mirror('n'.repeat(300));
    await settle();
    expect(bodies[0].submitter_name).toHaveLength(255);
  });

  it('logs a refusal with form type and status, and never the person', async () => {
    answer = { status: 400, body: { ok: false } };
    mirror(NAME);
    await settle();
    expect(mockLogger.error).toHaveBeenCalledWith(
      'system',
      'Inbox mirror rejected by receiver',
      expect.objectContaining({
        metadata: expect.objectContaining({ form_type: 'flash-bug-report', http_status: 400 }),
      }),
    );
    expect(everythingLogged()).not.toContain(EMAIL);
    expect(everythingLogged()).not.toContain(NAME);
  });
});

describe('help article comment mirror', () => {
  async function savedComment() {
    const row = await HelpArticleComment.create({
      articleSlug: 'getting-started',
      articleTitle: 'Getting Started',
      comment: 'It never says where the join code is.',
    });
    return String(row._id);
  }

  const mirror = (commentId: string, submitterName: string | null = NAME) =>
    mirrorHelpFeedbackToInbox({
      slug: 'getting-started',
      title: 'Getting Started',
      comment: 'It never says where the join code is.',
      commentId,
      submitterEmail: EMAIL,
      submitterName,
    });

  it('marks the saved comment sent, with the Inbox id', async () => {
    const id = await savedComment();
    mirror(id);
    await settle();
    const row: any = await HelpArticleComment.findById(id).lean();
    expect(row).toMatchObject({ inboxStatus: 'sent', inboxHttpStatus: 200, inboxId: 'inbox-1' });
    expect(await heldHelpComments()).toHaveLength(0);
  });

  it('keeps a refused comment, marked refused, and lists it for the admin', async () => {
    answer = { status: 400, body: { ok: false } };
    const id = await savedComment();
    mirror(id);
    await settle();
    const row: any = await HelpArticleComment.findById(id).lean();
    expect(row).toMatchObject({
      inboxStatus: 'refused',
      inboxHttpStatus: 400,
      comment: 'It never says where the join code is.',
    });
    const held: any[] = await heldHelpComments();
    expect(held.map((c) => String(c._id))).toEqual([id]);
  });

  it('logs the refusal with form type and status, and never the person', async () => {
    answer = { status: 400, body: { ok: false } };
    mirror(await savedComment());
    await settle();
    expect(mockLogger.error).toHaveBeenCalledWith(
      'system',
      'Help feedback rejected by Inbox',
      expect.objectContaining({
        metadata: expect.objectContaining({ form_type: 'flash-help-feedback', http_status: 400 }),
      }),
    );
    expect(everythingLogged()).not.toContain(EMAIL);
    expect(everythingLogged()).not.toContain(NAME);
  });

  it('marks a 5xx or a dropped connection failed, not refused', async () => {
    answer = { status: 503, body: { ok: false } };
    const id = await savedComment();
    mirror(id);
    await settle();
    expect(((await HelpArticleComment.findById(id).lean()) as any).inboxStatus).toBe('failed');

    global.fetch = jest.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const second = await savedComment();
    mirror(second);
    await settle();
    expect(((await HelpArticleComment.findById(second).lean()) as any).inboxStatus).toBe('failed');
  });

  it('says on the comment when the Inbox is not configured', async () => {
    delete process.env.INBOX_INGEST_SECRET;
    const id = await savedComment();
    mirror(id);
    await settle();
    expect(((await HelpArticleComment.findById(id).lean()) as any).inboxStatus).toBe(
      'not_configured',
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('leaves out a whitespace-only reader name', async () => {
    mirror(await savedComment(), '   ');
    await settle();
    expect(bodies[0]).not.toHaveProperty('submitter_name');
  });

  it('reads 408 and 429 as not now, and other 4xx as refused', () => {
    expect(inboxOutcome(400)).toBe('refused');
    expect(inboxOutcome(401)).toBe('refused');
    expect(inboxOutcome(408)).toBe('failed');
    expect(inboxOutcome(429)).toBe('failed');
    expect(inboxOutcome(500)).toBe('failed');
  });
});

describe('held comments for the admin', () => {
  it('lists a comment left pending past ten minutes, but not a fresh one', async () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const old = await HelpArticleComment.create({
      articleSlug: 'a',
      articleTitle: 'A',
      comment: 'old',
    });
    await HelpArticleComment.collection.updateOne(
      { _id: old._id },
      { $set: { createdAt: new Date('2026-12-09T11:40:00Z') } },
    );
    const fresh = await HelpArticleComment.create({
      articleSlug: 'b',
      articleTitle: 'B',
      comment: 'fresh',
    });
    await HelpArticleComment.collection.updateOne(
      { _id: fresh._id },
      { $set: { createdAt: new Date('2026-12-09T11:58:00Z') } },
    );
    const held: any[] = await heldHelpComments(now);
    expect(held.map((c) => c.comment)).toEqual(['old']);
  });
});
