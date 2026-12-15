// The paid plans' list prices, in US cents: the one place they are written down in
// this repo. The pricing page and the schema.org structured data search engines read
// (lib/structured-data.ts) both use these, so the two cannot disagree again. They did:
// the structured data still said 10.00 and 100.00 long after the page moved to $10.60
// and $103.29, and it had no Annual Pro offer
// (plans/bugs/2026-12-14-structured-data-old-prices.md).
//
// What a customer is charged is the Stripe price that each env var in
// app/api/stripe/checkout/route.ts names, not this file. Change a price in Stripe and
// here together.

export const PLAN_PRICES = {
  monthly: { name: 'Monthly Pro', cents: 1060 },
  lifetime: { name: 'Lifetime Learner', cents: 10329 },
  annual: { name: 'Annual Pro', cents: 10329 },
} as const;

export type PaidPlanId = keyof typeof PLAN_PRICES;

/** The price as a plain decimal amount, for example "10.60". */
export function planAmount(id: PaidPlanId): string {
  return (PLAN_PRICES[id].cents / 100).toFixed(2);
}

/** The price as shown to a reader, for example "$10.60". */
export function planPriceLabel(id: PaidPlanId): string {
  return `$${planAmount(id)}`;
}
