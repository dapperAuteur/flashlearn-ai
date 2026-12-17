/**
 * @jest-environment node
 *
 * The admin help routes write HelpArticle rows that the /help index lists, and that index
 * is prerendered at build time. Each write has to drop the prerender, or the admin's
 * change is live in the database and invisible on the page until the next deploy.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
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
jest.mock('../../../lib/feedback/heldHelpComments', () => ({ heldHelpComments: jest.fn(async () => []) }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
import { revalidatePath } from 'next/cache';

import { HelpArticle } from '@/models/HelpArticle';
import { POST } from '@/app/api/admin/help/route';
import { PATCH, DELETE } from '@/app/api/admin/help/[id]/route';

let mongod: MongoMemoryServer;

const json = (url: string, method: string, body: unknown) =>
  new NextRequest(url, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

const draft = {
  slug: 'a-new-article',
  title: 'A New Article',
  category: 'account',
  excerpt: 'Written in the admin',
  content: 'Body',
};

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
  (revalidatePath as jest.Mock).mockClear();
});

describe('admin help routes drop the prerendered /help index after a write', () => {
  it('POST creates and revalidates', async () => {
    const res = await POST(json('http://localhost/api/admin/help', 'POST', draft));
    expect(res.status).toBe(201);
    expect(revalidatePath).toHaveBeenCalledWith('/help');
  });

  it('POST does not revalidate when it refuses a duplicate slug', async () => {
    await HelpArticle.create(draft);
    const res = await POST(json('http://localhost/api/admin/help', 'POST', draft));
    expect(res.status).toBe(409);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('PATCH updates and revalidates', async () => {
    const row = await HelpArticle.create(draft);
    const res = await PATCH(
      json(`http://localhost/api/admin/help/${row._id}`, 'PATCH', { isPublished: false }),
      { params: Promise.resolve({ id: String(row._id) }) },
    );
    expect(res.status).toBe(200);
    expect((await HelpArticle.findById(row._id).lean<any>()).isPublished).toBe(false);
    expect(revalidatePath).toHaveBeenCalledWith('/help');
  });

  it('PATCH does not revalidate for an id that is not there', async () => {
    const res = await PATCH(
      json(`http://localhost/api/admin/help/${new mongoose.Types.ObjectId()}`, 'PATCH', { isPublished: false }),
      { params: Promise.resolve({ id: String(new mongoose.Types.ObjectId()) }) },
    );
    expect(res.status).toBe(404);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('DELETE removes and revalidates', async () => {
    const row = await HelpArticle.create(draft);
    const res = await DELETE(new NextRequest(`http://localhost/api/admin/help/${row._id}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: String(row._id) }),
    });
    expect(res.status).toBe(200);
    expect(await HelpArticle.countDocuments()).toBe(0);
    expect(revalidatePath).toHaveBeenCalledWith('/help');
  });

  it('refuses anyone but an admin and touches nothing', async () => {
    currentSession = { user: { id: 'u1', role: 'Teacher' } };
    const res = await POST(json('http://localhost/api/admin/help', 'POST', draft));
    expect(res.status).toBe(403);
    expect(await HelpArticle.countDocuments()).toBe(0);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
