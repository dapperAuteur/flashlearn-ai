// Every page path the app serves, written as Next.js route patterns. Middleware
// uses it to tell a protected page (a signed-out visitor is sent to sign in) from a
// path that no page answers (the request goes on to Next, which renders
// app/not-found.tsx with a 404 for everyone).
//
// History: before 2026-11-06 every path counted as public, so a mistyped URL showed
// the 404 page (witus task 153). The fix that made protected pages redirect again
// (commit 6d19242, witus task 155) treated every path outside the public list as
// protected, so a mistyped URL sent a signed-out visitor to sign in instead of the
// 404 page. This list is what lets the middleware tell the two apart.
//
// Kept in step with app/ by __tests__/middleware/app-routes.test.ts, which walks
// app/ and fails when a page is added, moved or removed without updating this list.
// API routes are not listed: the middleware matcher skips /api.

export const APP_ROUTES: readonly string[] = [
  '/',
  '/about',
  '/admin/ab-test',
  '/admin/analytics',
  '/admin/api-management',
  '/admin/archived',
  '/admin/campaigns',
  '/admin/campaigns/new',
  '/admin/cashapp',
  '/admin/categories',
  '/admin/conversations',
  '/admin/coupons',
  '/admin/dashboard',
  '/admin/featured',
  '/admin/flags',
  '/admin/health',
  '/admin/help',
  '/admin/invitations',
  '/admin/knowledge',
  '/admin/links',
  '/admin/logs',
  '/admin/promotions',
  '/admin/revenue',
  '/admin/routines',
  '/admin/seo',
  '/admin/settings',
  '/admin/shares',
  '/admin/users',
  '/analytics',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/signin',
  '/auth/signup',
  '/blog',
  '/blog/[slug]',
  '/changelog',
  '/claim',
  '/contact',
  '/dashboard',
  '/developer',
  '/developer/billing',
  '/developer/keys',
  '/developer/usage',
  '/developer/webhooks',
  '/docs/api',
  '/docs/api/children',
  '/docs/api/ecosystem',
  '/docs/api/generation',
  '/docs/api/getting-started',
  '/docs/api/link-tracking',
  '/docs/api/mastery',
  '/docs/api/offline-sync',
  '/docs/api/sessions',
  '/docs/api/spaced-repetition',
  '/docs/api/versus-mode',
  '/docs/api/webhooks',
  '/error',
  '/explore',
  '/flashcards',
  '/flashcards/export',
  '/generate',
  '/help',
  '/help/[slug]',
  '/history',
  '/offline',
  '/press',
  '/press/[slug]',
  '/pricing',
  '/privacy',
  '/profile',
  '/results/[sessionId]',
  '/road-map',
  '/road-map/admin-dashboard',
  '/roadmap',
  '/sets/[setId]',
  '/settings',
  '/study',
  '/teacher',
  '/teacher/assignments',
  '/teacher/classrooms',
  '/teacher/classrooms/[id]',
  '/teacher/students/[studentId]/analytics',
  '/team',
  '/team/[id]',
  '/team/create',
  '/terms',
  '/u/[username]',
  '/verification-error',
  '/verified',
  '/versus',
  '/versus/archive',
  '/versus/board/[challengeId]',
  '/versus/create',
  '/versus/history',
  '/versus/how-it-works',
  '/versus/join/[code]',
  '/versus/leaderboard',
  '/versus/play/[challengeId]',
  '/versus/preview/[code]',
  '/versus/results/[challengeId]',
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function patternToRegExp(pattern: string): RegExp {
  if (pattern === '/') return /^\/$/;
  const body = pattern
    .split('/')
    .slice(1)
    .map((segment) => {
      if (/^\[\[\.\.\.[^\]]+\]\]$/.test(segment)) return '(?:/[^/]+)*';
      if (/^\[\.\.\.[^\]]+\]$/.test(segment)) return '(?:/[^/]+)+';
      if (/^\[[^\]]+\]$/.test(segment)) return '/[^/]+';
      return `/${escapeRegExp(segment)}`;
    })
    .join('');
  // Case-insensitive on purpose: Next matches routes case-sensitively, so this can
  // only call more paths routes than Next does, never fewer. A wrong "route" answer
  // costs a sign-in redirect; a wrong "not a route" answer would skip the sign-in gate.
  return new RegExp(`^${body}$`, 'i');
}

const ROUTE_PATTERNS = APP_ROUTES.map(patternToRegExp);

function normalize(path: string): string {
  const collapsed = path.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

function matchesPattern(path: string): boolean {
  const normalized = normalize(path);
  return ROUTE_PATTERNS.some((re) => re.test(normalized));
}

/**
 * True when some page answers `pathname`, or when that cannot be ruled out.
 *
 * Errs toward "route": the path is checked both as sent and with its percent-escapes
 * decoded, with repeated slashes collapsed and a trailing slash dropped (next.config
 * sets skipTrailingSlashRedirect, so "/dashboard/" serves the dashboard). It is a
 * route if either form matches, so "/d%61shboard" and "/team/a%2Fb" keep the sign-in
 * gate. A path whose escapes do not decode is treated as a route too.
 */
export function isAppRoute(pathname: string): boolean {
  if (matchesPattern(pathname)) return true;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  return matchesPattern(decoded);
}
