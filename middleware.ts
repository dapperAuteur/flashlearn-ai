import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { edgeLogger, EdgeLogContext } from '@/lib/logging/edge-logger';
import { isReconProbe } from '@/lib/security/reconProbes';
import { isPublicPath as isPublicPathFor } from '@/lib/auth/publicPaths';
import { isAppRoute } from '@/lib/auth/appRoutes';
import { checkReconProbeRateLimit } from '@/lib/ratelimit/reconProbeLimit';
import {
  HOME_AB_COOKIE,
  HOME_AB_COOKIE_MAX_AGE,
  assignHomeVariant,
  isHomeAbTestEnabled,
} from '@/lib/analytics/ab-test';

const secret = process.env.NEXTAUTH_SECRET;

function getClientIp(request: NextRequest): string {
  const xForwardedFor = request.headers.get('x-forwarded-for');
  if (xForwardedFor) {
    return xForwardedFor.split(',')[0].trim();
  }
  return request.nextUrl.hostname;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Short-circuit recon probes before any auth / DB / logging work runs.
  // Apply per-IP rate limiting first so a single bot can't generate unbounded
  // 404 invocations; once an IP exceeds the cap (50 req / 5 min) it gets a 429
  // with Retry-After. If Redis is unavailable the limiter fails open and the
  // 404 path still returns.
  if (isReconProbe(pathname)) {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
    const { limited, retryAfterSeconds } = await checkReconProbeRateLimit(ip);
    if (limited) {
      return new Response(null, {
        status: 429,
        headers: retryAfterSeconds ? { 'Retry-After': String(retryAfterSeconds) } : undefined,
      });
    }
    return new Response(null, { status: 404 });
  }

  if (!secret) {
    console.error("[CRITICAL] Missing NEXTAUTH_SECRET in middleware.");
    return new Response("Internal Server Error", { status: 500 });
  }

  const token = await getToken({ req: request, secret: secret });

  // --- Suspended User Check ---
  if (token?.suspended === true) {
    edgeLogger.warn(EdgeLogContext.AUTH, `Suspended user attempted access, redirecting to signin.`, {
      ip: getClientIp(request),
      userId: token?.sub,
    });
    const signInUrl = new URL('/auth/signin', request.url);
    signInUrl.searchParams.set('error', 'suspended');
    return NextResponse.redirect(signInUrl);
  }

  // --- Admin Route Protection ---
  if (pathname.startsWith('/admin')) {
    if (token?.role === 'Admin') {
      return NextResponse.next();
    }
    edgeLogger.warn(EdgeLogContext.AUTH, `Unauthorized access to admin route, redirecting.`, {
      ip: getClientIp(request),
      userId: token?.sub,
    });
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  // --- Teacher Route Protection ---
  if (pathname.startsWith('/teacher')) {
    const teacherRoles = ['Teacher', 'Tutor', 'SchoolAdmin', 'Admin'];
    // A parent reaches a learner through linkedStudentIds rather than through a
    // classroom, so they have no business in classrooms or assignments and
    // every right to the progress of a student they are linked to. This only
    // decides who may ask; which students they may see is decided per request
    // by resolveStudySubject, against the same edges that govern proctoring.
    const progressRoles = [...teacherRoles, 'Parent'];
    const allowedRoles = pathname.startsWith('/teacher/students')
      ? progressRoles
      : teacherRoles;
    if (token?.role && allowedRoles.includes(token.role)) {
      return NextResponse.next();
    }
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  // --- General Protected Route Protection ---
  // The list and its matching rule live in lib/auth/publicPaths.ts. Matching is
  // exact or segment-prefix; '/' is the root only (it used to make every path
  // public).
  const isPublicPath = isPublicPathFor(pathname);

  // --- Paths no page answers ---
  // A mistyped URL gets the not-found page (404) whoever asks, signed in or not.
  // Without this, every path outside the public list counted as protected, so a
  // signed-out visitor who mistyped a URL was sent to sign in, and an unverified one
  // was told to verify their email. The list of real pages is in
  // lib/auth/appRoutes.ts; /admin and /teacher are gated above whatever the path.
  if (!isPublicPath && !isAppRoute(pathname)) {
    return NextResponse.next();
  }

  // --- Email Verification Check ---
  const authPaths = ['/auth/', '/api/auth/'];
  const isAuthPath = authPaths.some(path => pathname.startsWith(path));
  if (token && token.emailVerified === false && !isPublicPath && !isAuthPath) {
    edgeLogger.warn(EdgeLogContext.AUTH, `Unverified email user attempted access, redirecting to signin.`, {
      ip: getClientIp(request),
      userId: token?.sub,
    });
    const signInUrl = new URL('/auth/signin', request.url);
    signInUrl.searchParams.set('error', 'email_not_verified');
    return NextResponse.redirect(signInUrl);
  }

  if (!token && !isPublicPath) {
    // A relative callback (path + query), so the sign-in form's same-origin
    // check accepts it and it never names another host.
    const signInUrl = new URL('/auth/signin', request.url);
    signInUrl.searchParams.set('callbackUrl', `${pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(signInUrl);
  }

  const response = NextResponse.next();

  // Homepage A/B test: pin a first-time visitor to a variant via cookie so the
  // server renders the assigned design with no flash. Scoped to "/", public,
  // and fail-open — it never blocks or alters any other route, and only runs
  // when the test is switched on. Runs after the suspended/auth checks above so
  // it cannot bypass them.
  if (pathname === '/') {
    try {
      if (isHomeAbTestEnabled() && !request.cookies.get(HOME_AB_COOKIE)?.value) {
        response.cookies.set(HOME_AB_COOKIE, assignHomeVariant(), {
          path: '/',
          maxAge: HOME_AB_COOKIE_MAX_AGE,
          sameSite: 'lax',
        });
      }
    } catch {
      // Never let variant assignment break the homepage.
    }
  }

  return response;
}

export const config = {
  // `ingest` is excluded deliberately, and it is load-bearing. /ingest/* is the
  // reverse proxy to PostHog (see next.config.mjs). It is not in `publicPaths`, so
  // without this exclusion the `!token && !isPublicPath` branch above would 302 every
  // analytics request from a logged-out visitor to /auth/signin — silently dropping
  // exactly the anonymous traffic the analytics exist to measure, with no error
  // anywhere to notice. Excluding it here also saves an edge invocation per event.
  matcher: [
    '/((?!api|ingest|_next/static|_next/image|.*\\.png$|.*\\.ico$).*)',
  ],
};
