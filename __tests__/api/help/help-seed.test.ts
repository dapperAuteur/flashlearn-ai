/**
 * @jest-environment node
 *
 * POST /api/admin/help/seed
 *
 * The seeded help articles had drifted from the app: old $10 and $100 prices, a
 * third study mode that no screen offers, "Teams" and "Settings, Subscription"
 * menus that do not exist, and two articles titled "Studying Offline"
 * (plans/bugs/2026-09-21-help-article-content-drift.md). A plain seed skips every
 * slug already in the database, so fixing the text alone could never reach
 * production; update mode is the way corrected text gets there.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

let currentSession: { user: { id?: string; role?: string } } | null = null;

jest.mock('next-auth/next', () => ({
  getServerSession: jest.fn(async () => currentSession),
}));
jest.mock('../../../lib/auth/auth', () => ({ authOptions: {} }));
jest.mock('../../../lib/db/dbConnect', () => ({ __esModule: true, default: jest.fn(async () => undefined) }));
jest.mock('../../../lib/db/mongodb', () => ({ __esModule: true, default: Promise.resolve({}) }));

import { HelpArticle } from '@/models/HelpArticle';
import { POST } from '@/app/api/admin/help/seed/route';

let mongod: MongoMemoryServer;

const seed = (body?: unknown) =>
  POST(
    new NextRequest('http://localhost/api/admin/help/seed', {
      method: 'POST',
      ...(body === undefined
        ? {}
        : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
    }),
  );

const article = (slug: string) => HelpArticle.findOne({ slug }).lean<any>();

/** The plan names and prices the pricing page shows, read from its source. */
function pricingPageTiers(): { name: string; price: string }[] {
  const source = fs.readFileSync(path.join(process.cwd(), 'app/(public)/pricing/page.tsx'), 'utf8');
  const tiers = [...source.matchAll(/id: '\w+',\s*name: '([^']+)',\s*price: '(\$[\d.,]+)'/g)].map((m) => ({
    name: m[1],
    price: m[2],
  }));
  expect(tiers.map((t) => t.name)).toEqual(['Monthly Pro', 'Lifetime Learner', 'Annual Pro']);
  return tiers;
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await HelpArticle.deleteMany({});
  currentSession = { user: { id: 'admin-1', role: 'Admin' } };
});

describe('seeded article text matches the app', () => {
  beforeEach(async () => {
    const res = await seed();
    expect(res.status).toBe(200);
  });

  it('subscription-plans shows each plan at the price on the pricing page', async () => {
    const plans = await article('subscription-plans');
    for (const { name, price } of pricingPageTiers()) {
      expect(plans.content).toContain(`${name}: ${price}`);
      expect(plans.excerpt).toContain(price);
    }
    expect(plans.content + plans.excerpt).not.toMatch(/\$10(?![.\d])|\$100 one-time|\(\$100/);
    expect(plans.content).not.toMatch(/\*\*Settings\*\*\s*\S+\s*\*\*Subscription\*\*/);
  });

  it('no two published articles share a title', async () => {
    const titles = (await HelpArticle.find({ isPublished: true }).lean<any[]>()).map((a) => a.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('describes the two study modes the picker offers, not three', async () => {
    const all = (await HelpArticle.find().lean<any[]>()).map((a) => `${a.excerpt}\n${a.content}`).join('\n');
    expect(all).not.toMatch(/three study modes|three modes|Type Your Answer|type-your-answer/i);
    const modes = await article('study-modes-explained');
    expect(modes.content).toContain('## Classic');
    expect(modes.content).toContain('## Multiple Choice');
    expect(modes.content).toContain('math fact sets');
  });

  it('names the screens the app has', async () => {
    const teams = await article('teams-and-classrooms');
    expect(teams.content).toContain('**My Study Groups**');
    expect(teams.content).toContain('**Create Study Group**');
    expect(teams.content).not.toContain('Create Team');

    const account = await article('managing-your-account');
    expect(account.content).toContain('## Your Profile');
    expect(account.content).not.toMatch(/bio|study interests|followers-only|Export your data/i);

    const library = await article('your-library');
    expect(library.content).toMatch(/when you are signed in/);
  });

  it('does not seed the retired sync-conflicts article', async () => {
    expect(await article('resolving-sync-conflicts')).toBeNull();
  });

  it('offline-mode no longer promises offline edits or a sync toast', async () => {
    const offline = await article('offline-mode');
    expect(offline.title).toBe('How Offline Sync Works');
    expect(offline.content).not.toMatch(/Creating and editing|Green toast/i);
  });
});

describe('plain seed', () => {
  it('skips a slug already in the database: no duplicate, no overwrite', async () => {
    await HelpArticle.create({
      slug: 'subscription-plans',
      title: 'Subscription Plans',
      category: 'billing',
      excerpt: 'Pro ($10/month)',
      content: 'old text',
      isPublished: true,
    });
    await seed();
    await seed();
    expect(await HelpArticle.countDocuments({ slug: 'subscription-plans' })).toBe(1);
    expect((await article('subscription-plans')).content).toBe('old text');
  });
});

describe('update mode ({"refresh": true})', () => {
  it('rewrites stale text in place, keeps counts and publish state, and unpublishes retired slugs', async () => {
    const stale = await HelpArticle.create({
      slug: 'subscription-plans',
      title: 'Subscription Plans',
      category: 'billing',
      excerpt: 'Pro ($10/month)',
      content: '## Pro ($10/month)',
      isPublished: true,
      helpfulYes: 7,
      helpfulNo: 2,
    });
    await HelpArticle.create({
      slug: 'resolving-sync-conflicts',
      title: 'Resolving Sync Conflicts',
      category: 'offline',
      excerpt: 'Removed feature',
      content: 'Dashboard, Conflicts',
      isPublished: true,
    });

    const res = await seed({ refresh: true });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.updated).toBe(1);
    expect(body.retired).toBe(1);

    const plans = await article('subscription-plans');
    expect(String(plans._id)).toBe(String(stale._id));
    expect(plans.content).toContain('Monthly Pro: $10.60');
    expect(plans.helpfulYes).toBe(7);
    expect(plans.helpfulNo).toBe(2);
    expect(plans.isPublished).toBe(true);
    expect((await article('resolving-sync-conflicts')).isPublished).toBe(false);

    const again = await (await seed({ refresh: true })).json();
    expect(again.created).toBe(0);
    expect(again.updated).toBe(0);
    expect(again.retired).toBe(0);
  });

  it('is refused to anyone but an admin', async () => {
    currentSession = { user: { id: 'u1', role: 'Student' } };
    expect((await seed({ refresh: true })).status).toBe(403);
    expect(await HelpArticle.countDocuments()).toBe(0);
  });
});
