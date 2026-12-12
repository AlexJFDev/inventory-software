<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type Purchase, type Sale, type Summary } from '../api/client';
import { fmt } from '../money';
import MonthlyProfitChart from '../components/MonthlyProfitChart.vue';

const router = useRouter();
const summary = ref<Summary>();
const sales = ref<Sale[]>([]);
const purchases = ref<Purchase[]>([]);
const error = ref('');
const loaded = ref(false);

onMounted(async () => {
  try {
    [summary.value, sales.value, purchases.value] = await Promise.all([api.summary(), api.sales(), api.purchases()]);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loaded.value = true;
  }
});

const netCash = computed(() => (summary.value ? summary.value.revenue_cents - summary.value.fees_and_shipping_cents - summary.value.total_paid_cents : 0));

const statusOrder = ['held', 'in-build', 'listed', 'sold', 'discarded'];
const statuses = computed(() => {
  const by = summary.value?.items_by_status ?? {};
  const rows = statusOrder.map((s) => ({ status: s, units: by[s] ?? 0 }));
  const max = Math.max(1, ...rows.map((r) => r.units));
  return rows.map((r) => ({ ...r, pct: (r.units / max) * 100 }));
});
const recentSales = computed(() => sales.value.slice(0, 5));
const recentPurchases = computed(() => purchases.value.slice(0, 5));
const names = (s: Sale) => (s.items ?? []).map((i) => (i.quantity > 1 ? `${i.quantity}× ` : '') + i.description).join(', ');
</script>

<template>
  <h1>Dashboard</h1>
  <p v-if="error" class="err">{{ error }}</p>
  <template v-if="summary">
    <div class="tiles">
      <div class="tile"><span class="label">Realized profit</span><span class="value">{{ fmt(summary.realized_profit_cents) }}</span><span class="sub">after fees, shipping and cost basis</span></div>
      <div class="tile"><span class="label">Revenue</span><span class="value">{{ fmt(summary.revenue_cents) }}</span><span class="sub">{{ sales.length }} sale{{ sales.length === 1 ? '' : 's' }}</span></div>
      <div class="tile"><span class="label">Net cash</span><span class="value">{{ fmt(netCash) }}</span><span class="sub">revenue − fees − money spent</span></div>
      <div class="tile"><span class="label">Stock at cost</span><span class="value">{{ fmt(summary.on_hand_cost_cents) }}</span><span class="sub">unsold, not discarded</span></div>
      <div class="tile"><span class="label">Spent on purchases</span><span class="value">{{ fmt(summary.total_paid_cents) }}</span><span class="sub">{{ purchases.length }} purchase{{ purchases.length === 1 ? '' : 's' }}</span></div>
      <div class="tile"><span class="label">Fees + shipping</span><span class="value">{{ fmt(summary.fees_and_shipping_cents) }}</span><span class="sub">
        <template v-if="summary.written_off_cost_cents">{{ fmt(summary.written_off_cost_cents) }} written off</template><template v-else>nothing written off</template></span></div>
    </div>

    <section>
      <h2>Profit by month</h2>
      <MonthlyProfitChart :sales="sales" />
    </section>

    <section>
      <h2>Units by status</h2>
      <div v-for="r in statuses" :key="r.status" class="statusrow">
        <span class="name">{{ r.status }}</span>
        <span class="track"><span class="fill" :style="{ width: r.pct + '%' }" /></span>
        <span class="count">{{ r.units }}</span>
      </div>
    </section>

    <div class="two">
      <section>
        <h2>Recent sales</h2>
        <table>
          <thead><tr><th>Date</th><th>Items</th><th class="num">Profit</th></tr></thead>
          <tbody>
            <tr v-for="s in recentSales" :key="s.id" class="click" @click="router.push(`/sales/${s.id}`)">
              <td>{{ s.date }}</td><td>{{ names(s) }}</td><td class="num">{{ fmt(s.profit_cents) }}</td>
            </tr>
            <tr v-if="!recentSales.length"><td colspan="3" class="muted">No sales yet.</td></tr>
          </tbody>
        </table>
      </section>
      <section>
        <h2>Recent purchases</h2>
        <table>
          <thead><tr><th>Date</th><th>Description</th><th class="num">Paid</th></tr></thead>
          <tbody>
            <tr v-for="p in recentPurchases" :key="p.id" class="click" @click="router.push(`/purchases/${p.id}`)">
              <td>{{ p.date }}</td><td>{{ p.description }}</td><td class="num">{{ fmt(p.paid_cents) }}</td>
            </tr>
            <tr v-if="!recentPurchases.length"><td colspan="3" class="muted">No purchases yet.</td></tr>
          </tbody>
        </table>
      </section>
    </div>
  </template>
  <p v-else-if="!loaded" class="muted">Loading…</p>
</template>

<style scoped>
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: .75rem; margin-bottom: 1.5rem; }
.tile { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: .75rem 1rem; display: flex; flex-direction: column; gap: .15rem; }
.tile .label { color: var(--muted); font-size: .85rem; }
.tile .value { font-size: 1.6rem; font-weight: 600; font-variant-numeric: tabular-nums; }
.tile .sub { color: var(--muted); font-size: .8rem; }
section { margin-bottom: 1.5rem; }
h2 { font-size: 1.05rem; margin: 0 0 .5rem; }
.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 1.5rem; }
.statusrow { display: grid; grid-template-columns: 6rem 1fr 3rem; gap: .75rem; align-items: center; padding: .2rem 0; }
.statusrow .track { height: 8px; }
.statusrow .fill { display: block; height: 8px; border-radius: 0 4px 4px 0; background: #257de0; min-width: 0; }
@media (prefers-color-scheme: dark) { .statusrow .fill { background: #338ced; } }
.statusrow .count { text-align: right; font-variant-numeric: tabular-nums; }
</style>
