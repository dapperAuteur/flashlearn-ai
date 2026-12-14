/**
 * @jest-environment node
 *
 * POST /api/register: the name and email it stores (witus plan 46, 2026-12-09).
 *
 * The stored name travels to the WitUS Inbox on every feedback mirror. The
 * route used to check only `min(2)` on the raw value, so a two-space name was
 * stored and sent as junk, and a name over 255 characters was stored and made
 * every mirror from that user a 400. It now trims and holds the name to 1 to
 * 100 characters, as the profile edit does, and caps the email at 255.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest } from 'next/server';

const mockInserted: any[] = [];
jest.mock('../../../lib/db/mongodb', () => ({
  __esModule: true,
  default: Promise.resolve({
    db: () => ({
      collection: () => ({
        findOne: async () => null,
        insertOne: async (doc: any) => {
          mockInserted.push(doc);
          return { insertedId: { toString: () => 'user-1' } };
        },
        updateOne: async () => ({ acknowledged: true }),
      }),
    }),
  }),
}));
jest.mock('bcrypt', () => ({ hash: jest.fn(async () => 'hashed') }));
jest.mock('../../../lib/ratelimit/ratelimit', () => ({
  getRateLimiter: jest.fn(() => ({ limit: jest.fn(async () => ({ success: true, reset: 60 })) })),
}));
jest.mock('../../../lib/logging/authLogger', () => ({ logAuthEvent: jest.fn(async () => null) }));
jest.mock('../../../lib/logging/logger', () => ({
  Logger: { info: jest.fn(), warning: jest.fn(), error: jest.fn(async () => null) },
  LogContext: { AUTH: 'auth', SYSTEM: 'system' },
}));
jest.mock('../../../lib/email/mailgun', () => ({ sendVerificationEmail: jest.fn(async () => null) }));
jest.mock('../../../lib/outbox-trigger', () => ({ fireSignupTrigger: jest.fn(async () => null) }));

import { POST } from '@/app/api/register/route';

const valid = {
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  password: 'AStr0ng!Password',
  ageAttested: true,
};

const register = (body: unknown) =>
  POST(
    new NextRequest('http://localhost/api/register', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
  );

beforeEach(() => {
  mockInserted.length = 0;
});

describe('the name', () => {
  it('refuses a whitespace-only name instead of storing it', async () => {
    const res = await register({ ...valid, name: '  ' });
    expect(res.status).toBe(400);
    expect(mockInserted).toHaveLength(0);
  });

  it('refuses a name over 100 characters, the profile edit limit', async () => {
    const res = await register({ ...valid, name: 'n'.repeat(101) });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      details: { name: ['Name must be 100 characters or less'] },
    });
    expect(mockInserted).toHaveLength(0);
  });

  it('stores the name trimmed', async () => {
    const res = await register({ ...valid, name: '  Ada Lovelace  ' });
    expect(res.status).toBe(201);
    expect(mockInserted[0].name).toBe('Ada Lovelace');
  });

  it('accepts a one-character name, as the profile edit does', async () => {
    const res = await register({ ...valid, name: 'X' });
    expect(res.status).toBe(201);
    expect(mockInserted[0].name).toBe('X');
  });
});

describe('the email', () => {
  it('refuses an address over 255 characters, which the Inbox would refuse', async () => {
    const res = await register({ ...valid, email: 'a'.repeat(64) + '@' + 'b'.repeat(187) + '.com' });
    expect(res.status).toBe(400);
    expect(mockInserted).toHaveLength(0);
  });

  it('refuses an address the Inbox would refuse', async () => {
    for (const email of ['first&last@example.com', 'user@localhost']) {
      expect((await register({ ...valid, email })).status).toBe(400);
    }
    expect(mockInserted).toHaveLength(0);
  });

  it('stores the address trimmed', async () => {
    const res = await register({ ...valid, email: ' ada@example.com ' });
    expect(res.status).toBe(201);
    expect(mockInserted[0].email).toBe('ada@example.com');
  });
});
