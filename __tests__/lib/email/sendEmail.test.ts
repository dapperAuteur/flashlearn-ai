/**
 * @jest-environment node
 *
 * sendEmail sends through Mailgun's HTTP API and never throws. The Cash App route fires it without
 * awaiting, and the study-reminder cron counts from its result, so a failure must come back as
 * `{ success: false }` rather than a rejected promise. mailgun.js is mocked: nothing here reaches
 * Mailgun.
 */

const create = jest.fn();
const client = jest.fn(() => ({ messages: { create } }));
jest.mock('mailgun.js', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ client })),
}));

import { sendEmail } from '@/lib/email/sendEmail';

const MESSAGE = { to: 'learner@example.com', subject: 'Time to study', html: '<p>Hi</p>' };
const ENV = { ...process.env };

beforeEach(() => {
  create.mockReset();
  client.mockClear();
  process.env = { ...ENV, MAILGUN_API_KEY: 'test-key', MAILGUN_DOMAIN: 'mg.example.com', EMAIL_FROM: 'Sender <noreply@example.com>' };
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(() => {
  process.env = ENV;
});

describe('sendEmail', () => {
  it('sends the message through Mailgun on the configured domain', async () => {
    create.mockResolvedValue({ id: '<abc@mg.example.com>', status: 200 });

    const result = await sendEmail(MESSAGE);

    expect(client).toHaveBeenCalledWith({ username: 'api', key: 'test-key' });
    expect(create).toHaveBeenCalledWith('mg.example.com', {
      from: 'Sender <noreply@example.com>',
      to: 'learner@example.com',
      subject: 'Time to study',
      html: '<p>Hi</p>',
    });
    expect(result).toEqual({ success: true, messageId: '<abc@mg.example.com>' });
  });

  it('falls back to the shared sender when EMAIL_FROM is unset', async () => {
    delete process.env.EMAIL_FROM;
    create.mockResolvedValue({ id: 'x', status: 200 });

    await sendEmail(MESSAGE);

    expect(create.mock.calls[0][1].from).toBe('FlashLearnAI.WitUS.Online <noreply@witus.online>');
  });

  it.each(['MAILGUN_API_KEY', 'MAILGUN_DOMAIN'])('reports, without sending, when %s is missing', async (name) => {
    delete process.env[name];

    const result = await sendEmail(MESSAGE);

    expect(create).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
    expect(String(result.error)).toMatch(/Mailgun is not configured/);
  });

  it('reports a Mailgun failure instead of throwing', async () => {
    create.mockRejectedValue(new Error('Forbidden'));

    await expect(sendEmail(MESSAGE)).resolves.toEqual({ success: false, error: new Error('Forbidden') });
  });
});
