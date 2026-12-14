/**
 * @jest-environment node
 *
 * A path no page answers shows the 404 page to everyone; a real page outside the
 * public list still sends a signed-out visitor to sign in.
 *
 * History: before 2026-11-06 every path counted as public, so mistyped URLs got the
 * 404 page (witus task 153). Commit 6d19242 (witus task 155) closed that hole by
 * treating every path outside the public list as protected, and from then on
 * https://flashlearnai.witus.online/this-page-does-not-exist-xyz answered 307 to
 * /auth/signin. These tests pin both directions, and keep lib/auth/appRoutes.ts in
 * step with the pages under app/.
 */
import fs from 'fs';
import path from 'path';

let currentToken: Record<string, unknown> | null = null;

jest.mock('next-auth/jwt', () => ({ getToken: jest.fn(async () => currentToken) }));
jest.mock('../../lib/logging/edge-logger', () => ({
  edgeLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  EdgeLogContext: { AUTH: 'auth', SECURITY: 'security', SYSTEM: 'system' },
}));
jest.mock('../../lib/ratelimit/reconProbeLimit', () => ({
  checkReconProbeRateLimit: jest.fn(async () => ({ limited: false })),
}));

import type { NextResponse } from 'next/server';
import { NextRequest } from 'next/server';
import { APP_ROUTES, isAppRoute } from '@/lib/auth/appRoutes';

process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'test-secret';
let middleware: (request: NextRequest) => Promise<NextResponse | Response>;

beforeAll(async () => {
  ({ middleware } = await import('@/middleware'));
});

afterEach(() => {
  currentToken = null;
});

const ORIGIN = 'https://flashlearnai.witus.online';
const get = (p: string) => middleware(new NextRequest(`${ORIGIN}${p}`));

// Paths no page answers. The first is the one from the bug report.
const NOT_A_PAGE = [
  '/this-page-does-not-exist-xyz',
  '/dashbaord',
  '/dashboardx',
  '/blogroll',
  '/versus/play',
  '/versus/boards-admin',
  '/team/64d000000000000000000001/extra',
  '/flashcards/export/now',
  '/auth/nowhere',
];

/** Walk app/ the way the App Router does and list every page path as a pattern. */
function routesFromAppDir(): string[] {
  const appDir = path.join(process.cwd(), 'app');
  const found = new Set<string>();
  const walk = (dir: string, segments: string[]) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const name = entry.name;
        if (segments.length === 0 && name === 'api') continue; // matcher skips /api
        if (name.startsWith('_')) continue; // private folder, not routable
        // Route groups "(x)" and parallel slots "@x" add no URL segment.
        const routed = /^\(.*\)$/.test(name) || name.startsWith('@') ? segments : [...segments, name];
        walk(path.join(dir, name), routed);
      } else if (/^(page|route)\.(tsx|ts|jsx|js|mdx)$/.test(entry.name)) {
        found.add(`/${segments.join('/')}`);
      }
    }
  };
  walk(appDir, []);
  return [...found].sort();
}

describe('lib/auth/appRoutes.ts', () => {
  it('lists exactly the pages under app/ (add or remove a page, update the list)', () => {
    expect([...APP_ROUTES].sort()).toEqual(routesFromAppDir());
  });

  it.each([
    '/',
    '/dashboard',
    '/team/64d000000000000000000001',
    '/versus/play/VS-ABC234',
    '/teacher/students/64d000000000000000000001/analytics',
  ])('%s is a page', (p) => {
    expect(isAppRoute(p)).toBe(true);
  });

  it.each(NOT_A_PAGE)('%s is not a page', (p) => {
    expect(isAppRoute(p)).toBe(false);
  });

  // Each of these must keep the sign-in gate: calling a real page "not a page"
  // would let a signed-out visitor past the middleware.
  it.each(['/dashboard/', '//dashboard', '/DASHBOARD', '/d%61shboard', '/team%2Fcreate', '/team/a%2Fb', '/%E0%A4%A'])(
    '%s is read as a page (errs toward the sign-in gate)',
    (p) => {
      expect(isAppRoute(p)).toBe(true);
    },
  );
});

describe('middleware, a path no page answers', () => {
  it.each(NOT_A_PAGE)('signed out, %s goes on to the 404 page instead of sign-in', async (p) => {
    const res = await get(p);
    expect(res.headers.get('location')).toBeNull();
    expect(res.status).toBe(200); // NextResponse.next(); Next then renders app/not-found.tsx
  });

  it('an unverified user who mistypes a URL also gets the 404 page', async () => {
    currentToken = { sub: 'u1', role: 'Student', emailVerified: false };
    const res = await get('/this-page-does-not-exist-xyz');
    expect(res.headers.get('location')).toBeNull();
  });

  it('a signed-in user who mistypes a URL gets the 404 page', async () => {
    currentToken = { sub: 'u1', role: 'Student', emailVerified: true };
    const res = await get('/this-page-does-not-exist-xyz');
    expect(res.headers.get('location')).toBeNull();
  });
});

describe('middleware, protected pages still require sign-in', () => {
  it('/dashboard sends a signed-out visitor to sign in', async () => {
    const res = await get('/dashboard');
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe('/auth/signin');
    expect(location.searchParams.get('callbackUrl')).toBe('/dashboard');
  });

  it.each(['/dashboard/', '/DASHBOARD', '/d%61shboard', '/team/64d000000000000000000001', '/versus/play/VS-ABC234'])(
    '%s sends a signed-out visitor to sign in',
    async (p) => {
      const res = await get(p);
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get('location')!).pathname).toBe('/auth/signin');
    },
  );

  it('a missing page under /admin is still gated by role, not shown', async () => {
    currentToken = { sub: 'u1', role: 'Student', emailVerified: true };
    const res = await get('/admin/does-not-exist');
    expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard');
  });
});
