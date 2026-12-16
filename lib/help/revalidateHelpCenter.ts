import { revalidatePath } from 'next/cache';

/**
 * Drops the prerendered /help index so the next visitor gets a fresh one.
 *
 * app/(public)/help/page.tsx reads its article list from the database with no dynamic
 * API, so Next prerenders it once at build time and serves that copy until the next
 * deploy. Every route that writes a HelpArticle calls this, otherwise an admin's change
 * is live in the database and invisible on /help: on 2026-12-15 the update button
 * reported one retired article unpublished while /help went on listing it among 15.
 * /help/[slug] reads its params and is rendered per request, so it needs nothing.
 */
export function revalidateHelpCenter(): void {
  revalidatePath('/help');
}
