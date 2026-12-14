/**
 * @jest-environment node
 *
 * POST /api/versus/challenges: which tiers get the paid Versus limits.
 *
 * isUserPaid compared the tier with 'Lifetime Learner' only, so Monthly Pro and
 * Annual Pro subscribers got the free caps: 3 challenges a day, Classic mode only,
 * 5 participants and a 24-hour expiry
 * (plans/bugs/2026-12-14-versus-counts-only-lifetime-as-paid.md). One user per tier.
 */
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

let currentSession: { user: { id: string } } | null = null;

jest.mock('next-auth/next', () => ({
  getServerSession: jest.fn(async () => currentSession),
}));
jest.mock('../../../lib/auth/auth', () => ({ authOptions: {} }));
jest.mock('../../../lib/db/dbConnect', () => ({ __esModule: true, default: jest.fn(async () => undefined) }));
jest.mock('../../../lib/db/mongodb', () => ({ __esModule: true, default: Promise.resolve({}) }));
jest.mock('../../../lib/ratelimit/ratelimit', () => ({
  getRateLimiter: jest.fn(() => ({ limit: jest.fn(async () => ({ success: true, reset: 60 })) })),
}));
jest.mock('../../../lib/switchy', () => ({
  createShortLink: jest.fn(async () => null),
  toSwitchySlug: jest.fn((a: string, b: string) => `${a}-${b}`),
}));
jest.mock('../../../lib/outbox-trigger', () => ({ fireOutboxDrafts: jest.fn() }));

import { POST } from '@/app/api/versus/challenges/route';

let mongod: MongoMemoryServer;
const setId = new mongoose.Types.ObjectId();

const create = (body: Record<string, unknown>) =>
  POST(
    new NextRequest('http://localhost/api/versus/challenges', {
      method: 'POST',
      body: JSON.stringify({ flashcardSetId: String(setId), ...body }),
      headers: { 'Content-Type': 'application/json' },
    }),
  );

async function userWith(subscriptionTier: string, role = 'Student'): Promise<string> {
  const _id = new mongoose.Types.ObjectId();
  await mongoose.connection.collection('users').insertOne({
    _id,
    name: `${subscriptionTier} user`,
    email: `${_id}@example.invalid`,
    role,
    subscriptionTier,
    profiles: [],
  });
  return String(_id);
}

const hoursUntil = (iso: string) => Math.round((new Date(iso).getTime() - Date.now()) / 3_600_000);

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await mongoose.connection.collection('flashcard_sets').insertOne({
    _id: setId,
    title: 'Capitals',
    isPublic: true,
    flashcards: [
      { _id: new mongoose.Types.ObjectId(), front: 'France', back: 'Paris' },
      { _id: new mongoose.Types.ObjectId(), front: 'Peru', back: 'Lima' },
    ],
  });
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await mongoose.connection.collection('challenges').deleteMany({});
});

describe.each(['Monthly Pro', 'Annual Pro', 'Lifetime Learner'])('%s', (tier) => {
  beforeEach(async () => {
    currentSession = { user: { id: await userWith(tier) } };
  });

  it('gets the paid limits: multiple choice, 72-hour expiry, the scope maximum', async () => {
    const res = await create({ studyMode: 'multiple-choice', scope: 'public', maxParticipants: 50 });
    expect(res.status).toBe(201);
    const { challenge } = await res.json();
    expect(hoursUntil(challenge.expiresAt)).toBe(72);
    expect(challenge.maxParticipants).toBe(50);
  });

  it('is not held to the free 3-a-day cap', async () => {
    for (let i = 0; i < 4; i++) {
      expect((await create({ studyMode: 'classic' })).status).toBe(201);
    }
  });
});

describe('Free', () => {
  beforeEach(async () => {
    currentSession = { user: { id: await userWith('Free') } };
  });

  it('keeps the free limits: Classic only, 24-hour expiry, 5 participants', async () => {
    expect((await create({ studyMode: 'multiple-choice' })).status).toBe(403);
    const res = await create({ studyMode: 'classic', scope: 'public', maxParticipants: 50 });
    expect(res.status).toBe(201);
    const { challenge } = await res.json();
    expect(hoursUntil(challenge.expiresAt)).toBe(24);
    expect(challenge.maxParticipants).toBe(5);
  });

  it('is held to 3 challenges a day', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await create({ studyMode: 'classic' })).status).toBe(201);
    }
    expect((await create({ studyMode: 'classic' })).status).toBe(403);
  });
});

describe('Admin on the Free tier', () => {
  it('gets the paid limits, as everywhere else in the app (hasFullAccess)', async () => {
    currentSession = { user: { id: await userWith('Free', 'Admin') } };
    expect((await create({ studyMode: 'multiple-choice' })).status).toBe(201);
  });
});
