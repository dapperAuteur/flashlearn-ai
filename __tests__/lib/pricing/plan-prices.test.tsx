/**
 * The pricing page and the schema.org structured data show the same prices, from one
 * source (lib/pricing/plans.ts).
 *
 * The structured data search engines read still said 10.00 (Monthly Pro) and 100.00
 * (Lifetime Learner), with no Annual Pro offer, long after the page moved to $10.60
 * and $103.29 (plans/bugs/2026-12-14-structured-data-old-prices.md).
 */
import fs from 'fs';
import path from 'path';
import { render, screen, waitFor } from '@testing-library/react';
import { PLAN_PRICES, planAmount, planPriceLabel, type PaidPlanId } from '@/lib/pricing/plans';
import { softwareApplicationSchema } from '@/lib/structured-data';

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}));
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: jest.fn() }),
}));

import PricingPage from '@/app/(public)/pricing/page';

const PAID = Object.keys(PLAN_PRICES) as PaidPlanId[];

describe('lib/pricing/plans.ts', () => {
  it('formats cents as the page and the structured data need them', () => {
    expect(planAmount('monthly')).toBe('10.60');
    expect(planPriceLabel('monthly')).toBe('$10.60');
    expect(planAmount('lifetime')).toBe('103.29');
    expect(planAmount('annual')).toBe('103.29');
  });
});

describe('structured data offers', () => {
  const offers = softwareApplicationSchema().offers as { name?: string; price: string }[];

  it('lists every paid plan at the price in lib/pricing/plans.ts, Annual Pro included', () => {
    for (const id of PAID) {
      const offer = offers.find((o) => o.name === PLAN_PRICES[id].name);
      expect(offer).toBeDefined();
      expect(offer!.price).toBe(planAmount(id));
    }
  });

  it('no longer advertises the old 10.00 and 100.00 prices', () => {
    const prices = offers.map((o) => o.price);
    expect(prices).not.toContain('10.00');
    expect(prices).not.toContain('100.00');
  });
});

describe('pricing page', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'app/(public)/pricing/page.tsx'), 'utf8');

  it('takes its plan prices from lib/pricing/plans.ts, not literals', () => {
    expect(source).toContain("from '@/lib/pricing/plans'");
    // The subscription tiers; the API plans further down the page are a separate list.
    const start = source.indexOf('const tiers = [');
    const tiers = source.slice(start, source.indexOf('\n];', start));
    expect(start).toBeGreaterThan(-1);
    expect(tiers).not.toMatch(/price:\s*'\$\d/);
    expect(source).not.toMatch(/\$103\.29|\$10\.60/);
  });

  function mockFetch(foundersActive: boolean) {
    global.fetch = jest.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      const body = u.includes('/api/pricing/founders')
        ? { limit: 100, count: 10, remaining: foundersActive ? 90 : 0, foundersActive, active: foundersActive, promo: null }
        : u.includes('/api/promo/active')
          ? { promotion: null }
          : {};
      return { ok: true, json: async () => body } as Response;
    }) as unknown as typeof fetch;
  }

  it('shows Monthly Pro and Lifetime Learner at the shared prices while founder spots remain', async () => {
    mockFetch(true);
    render(<PricingPage />);
    await waitFor(() => expect(screen.getByText('Lifetime Learner')).toBeInTheDocument());
    expect(screen.getAllByText(planPriceLabel('monthly')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(planPriceLabel('lifetime')).length).toBeGreaterThan(0);
  });

  it('shows Annual Pro at the shared price once founder spots are gone', async () => {
    mockFetch(false);
    render(<PricingPage />);
    await waitFor(() => expect(screen.getByText('Annual Pro')).toBeInTheDocument());
    expect(screen.getAllByText(planPriceLabel('annual')).length).toBeGreaterThan(0);
  });
});
