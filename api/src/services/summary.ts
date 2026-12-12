import type { DB } from '../db/index.ts';

export interface Summary {
  total_paid_cents: number;
  revenue_cents: number;
  fees_and_shipping_cents: number;
  realized_profit_cents: number;
  on_hand_cost_cents: number;
  written_off_cost_cents: number;
  items_by_status: Record<string, number>; // units, not rows
}

export function summary(db: DB): Summary {
  const one = (sql: string) => (db.prepare(sql).get() as { v: number }).v;
  const revenue = one('SELECT COALESCE(SUM(price_cents),0) AS v FROM sales');
  const fees = one('SELECT COALESCE(SUM(fees_cents + shipping_cents),0) AS v FROM sales');
  const soldCost = one("SELECT COALESCE(SUM(cost_basis_cents),0) AS v FROM items WHERE status = 'sold'");
  const byStatus: Record<string, number> = {};
  for (const r of db.prepare('SELECT status, SUM(quantity) AS n FROM items GROUP BY status').all() as unknown as { status: string; n: number }[]) {
    byStatus[r.status] = r.n;
  }
  return {
    total_paid_cents: one('SELECT COALESCE(SUM(paid_cents),0) AS v FROM purchases'),
    revenue_cents: revenue,
    fees_and_shipping_cents: fees,
    realized_profit_cents: revenue - fees - soldCost,
    on_hand_cost_cents: one("SELECT COALESCE(SUM(cost_basis_cents),0) AS v FROM items WHERE status NOT IN ('sold','discarded')"),
    written_off_cost_cents: one("SELECT COALESCE(SUM(cost_basis_cents),0) AS v FROM items WHERE status = 'discarded'"),
    items_by_status: byStatus,
  };
}
