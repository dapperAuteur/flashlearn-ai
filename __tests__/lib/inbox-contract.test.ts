/**
 * @jest-environment node
 *
 * The WitUS Inbox's schema at FlashLearn's edge (witus plan 46, 2026-12-09).
 *
 * The Inbox refuses a whole submission (400) when one field breaks its schema.
 * These tests hold `toInboxContract` and `sendToInbox` to that schema: the email
 * pattern equal to zod 4's own source and to answers taken from the Inbox's
 * zod; a blank or whitespace-only name left out instead of sent; a long name
 * capped; an email the Inbox would refuse left out so the rest arrives; and the
 * signature computed over the shaped bytes that are actually sent.
 */
import { createHmac } from 'node:crypto';
import {
  INBOX_EMAIL_PATTERN,
  isInboxEmail,
  toInboxContract,
} from '@/lib/inbox-contract';
import { sendToInbox, type InboxSubmission } from '@/lib/inbox-sender';

// zod 4.3.6's `regexes.email.source` (flags: none), copied from witus-inbox's
// node_modules (`zod/v4/core/regexes.js`) on 2026-12-09.
const ZOD_EMAIL_SOURCE =
  "^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$";

// Each address and what `z.string().email().max(255).safeParse(address).success`
// answered, run with Node against witus-inbox's own node_modules on 2026-12-09.
const ZOD_ANSWERS: Array<[string, boolean]> = [
  ['learner@example.com', true],
  ["o'neil@example.com", true],
  ['a+b@example.co.uk', true],
  ['first.last@sub.example.org', true],
  ['UPPER@EXAMPLE.COM', true],
  ['a_b-c@ex-ample.com', true],
  ['x@y.io', true],
  ['a@123.com', true],
  ['first&last@example.com', false],
  ['a!b@example.com', false],
  ["o'@example.com", false],
  ['user@localhost', false],
  ['user@[127.0.0.1]', false],
  ['user@site.xn--p1ai', false],
  ['.dot@example.com', false],
  ['a..b@example.com', false],
  ['dot.@example.com', false],
  ['a@-example.com', false],
  ['a@example.c', false],
  ['a@example.com.', false],
  ['a b@example.com', false],
  [' a@example.com', false],
  ['a@example.com ', false],
  ['a@example.com\n', false],
  ['é@example.com', false],
  ['a@exa_mple.com', false],
  ['a@example.c0m', false],
  ['', false],
  ['a'.repeat(64) + '@' + 'b'.repeat(186) + '.com', true], // 255 characters
  ['a'.repeat(64) + '@' + 'b'.repeat(187) + '.com', false], // 256 characters
];

describe('the email rule is the Inbox zod rule', () => {
  it('is zod 4.3.6 regexes.email, character for character, with no flags', () => {
    expect(INBOX_EMAIL_PATTERN.source).toBe(ZOD_EMAIL_SOURCE);
    expect(INBOX_EMAIL_PATTERN.flags).toBe('');
  });

  it.each(ZOD_ANSWERS)('answers %j as the Inbox zod did (%s)', (address, accepted) => {
    expect(isInboxEmail(address)).toBe(accepted);
  });
});

const base: InboxSubmission = { form_type: 'flash-feedback', payload: { message: 'hi' } };

describe('toInboxContract', () => {
  it('leaves out a whitespace-only name and email instead of sending them', () => {
    const shaped = toInboxContract({ ...base, submitter_name: '  ', submitter_email: ' \t ' });
    expect(shaped).not.toHaveProperty('submitter_name');
    expect(shaped).not.toHaveProperty('submitter_email');
  });

  it('leaves out an empty, null or missing name', () => {
    for (const submitter_name of ['', null, undefined]) {
      const shaped = toInboxContract({ ...base, submitter_name } as unknown as InboxSubmission);
      expect(shaped).not.toHaveProperty('submitter_name');
    }
  });

  it('trims a name and an email', () => {
    const shaped = toInboxContract({
      ...base,
      submitter_name: '  Ada Lovelace  ',
      submitter_email: '  ada@example.com ',
    });
    expect(shaped.submitter_name).toBe('Ada Lovelace');
    expect(shaped.submitter_email).toBe('ada@example.com');
  });

  it('caps a name at 255 without splitting an emoji', () => {
    expect(toInboxContract({ ...base, submitter_name: 'n'.repeat(300) }).submitter_name).toBe(
      'n'.repeat(255),
    );
    const emojiAtCut = 'n'.repeat(254) + '\u{1F600}';
    const capped = toInboxContract({ ...base, submitter_name: emojiAtCut }).submitter_name ?? '';
    expect(capped).toBe('n'.repeat(254));
    expect(capped.length).toBeLessThanOrEqual(255);
  });

  it('leaves out an email the Inbox would refuse and keeps the rest', () => {
    for (const address of ['first&last@example.com', 'user@localhost', 'a'.repeat(251) + '@x.io']) {
      const shaped = toInboxContract({ ...base, submitter_email: address, submitter_name: 'Ada' });
      expect(shaped).not.toHaveProperty('submitter_email');
      expect(shaped.submitter_name).toBe('Ada');
      expect(shaped.payload).toEqual({ message: 'hi' });
    }
  });

  it('caps the form type at 120 and allows only normal or high', () => {
    expect(toInboxContract({ ...base, form_type: 'f'.repeat(130) }).form_type).toBe(
      'f'.repeat(120),
    );
    expect(toInboxContract({ ...base, priority: 'high' }).priority).toBe('high');
    expect(toInboxContract(base).priority).toBe('normal');
    const urgent = { ...base, priority: 'urgent' } as unknown as InboxSubmission;
    expect(toInboxContract(urgent).priority).toBe('normal');
  });
});

describe('sendToInbox sends the shaped body', () => {
  const realFetch = global.fetch;
  let sent: { body: string; headers: Record<string, string> } | null = null;

  beforeEach(() => {
    sent = null;
    global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) => {
      sent = { body: String(init?.body), headers: init?.headers as Record<string, string> };
      return new Response(JSON.stringify({ ok: true, id: 'inbox-1' }), { status: 200 });
    }) as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = realFetch;
  });

  const secret = 'test-only-secret-0123456789abcdef0123';

  it('never puts a blank name or an unacceptable email on the wire', async () => {
    const result = await sendToInbox({
      inboxUrl: 'https://inbox.example.test/api/ingest',
      sourceSlug: 'flashlearn-ai',
      hmacSecret: secret,
      submission: {
        ...base,
        submitter_name: '  ',
        submitter_email: 'first&last@example.com',
      },
    });
    expect(result.ok).toBe(true);
    const body = JSON.parse(sent!.body);
    expect(body).not.toHaveProperty('submitter_name');
    expect(body).not.toHaveProperty('submitter_email');
    expect(body.payload).toEqual({ message: 'hi' });
  });

  it('caps a 300-character name before signing, and signs the bytes it sends', async () => {
    await sendToInbox({
      inboxUrl: 'https://inbox.example.test/api/ingest',
      sourceSlug: 'flashlearn-ai',
      hmacSecret: secret,
      submission: { ...base, submitter_name: 'n'.repeat(300) },
    });
    expect(JSON.parse(sent!.body).submitter_name).toHaveLength(255);
    const stamp = sent!.headers['X-Witus-Timestamp'];
    const expected = createHmac('sha256', secret).update(`${stamp}.${sent!.body}`).digest('hex');
    expect(sent!.headers['X-Witus-Signature']).toBe(`sha256=${expected}`);
  });
});
