import formData from 'form-data';
import Mailgun from 'mailgun.js';

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
}

export interface SendEmailResult {
  success: boolean;
  messageId?: string;
  error?: unknown;
}

/** The same fallback sender the other Mailgun paths use when EMAIL_FROM is unset. */
const DEFAULT_FROM = 'FlashLearnAI.WitUS.Online <noreply@witus.online>';

/**
 * Send one HTML email through Mailgun's HTTP API, the mailer every FlashLearnAI email uses
 * (CLAUDE.md, "Email rule"). It replaces an SMTP path through nodemailer, which also created a
 * throwaway Ethereal test account on every send, production included.
 *
 * It never throws: the Cash App route fires sends without awaiting them, so every failure,
 * including missing configuration, comes back as `{ success: false, error }`.
 */
export async function sendEmail({ to, subject, html }: EmailOptions): Promise<SendEmailResult> {
  const key = process.env.MAILGUN_API_KEY;
  const domain = process.env.MAILGUN_DOMAIN;
  if (!key || !domain) {
    const error = new Error('Mailgun is not configured: set MAILGUN_API_KEY and MAILGUN_DOMAIN');
    console.warn(`[email] ${error.message}. Not sent: "${subject}"`);
    return { success: false, error };
  }

  try {
    const mg = new Mailgun(formData).client({ username: 'api', key });
    const result = await mg.messages.create(domain, {
      from: process.env.EMAIL_FROM || DEFAULT_FROM,
      to,
      subject,
      html,
    });
    return { success: true, messageId: result.id };
  } catch (error) {
    console.error('[email] Mailgun send failed:', error);
    return { success: false, error };
  }
}
