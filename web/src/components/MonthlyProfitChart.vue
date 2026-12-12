<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Sale } from '../api/client';
import { fmt } from '../money';

const props = defineProps<{ sales: Sale[] }>();

interface Month { key: string; label: string; profit: number; revenue: number; count: number }

const monthLabel = (key: string) =>
  new Date(`${key}-01T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });

// One bar per calendar month, gaps filled with zero, last 12 months.
const months = computed<Month[]>(() => {
  const by = new Map<string, Month>();
  for (const s of props.sales) {
    const key = s.date.slice(0, 7);
    const m = by.get(key) ?? { key, label: monthLabel(key), profit: 0, revenue: 0, count: 0 };
    m.profit += s.profit_cents;
    m.revenue += s.price_cents;
    m.count++;
    by.set(key, m);
  }
  const keys = [...by.keys()].sort();
  if (!keys.length) return [];
  const out: Month[] = [];
  let [y, mo] = keys[0].split('-').map(Number);
  const [ey, em] = keys[keys.length - 1].split('-').map(Number);
  while (y < ey || (y === ey && mo <= em)) {
    const key = `${y}-${String(mo).padStart(2, '0')}`;
    out.push(by.get(key) ?? { key, label: monthLabel(key), profit: 0, revenue: 0, count: 0 });
    if (++mo > 12) { mo = 1; y++; }
  }
  return out.slice(-12);
});

// Nice axis: round the range outward to 1/2/5 x 10^n steps.
function niceScale(lo: number, hi: number) {
  const span = Math.max(hi - lo, 100);
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? 10 * mag;
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max + 1e-6; t += step) ticks.push(t);
  return { min, max, ticks };
}

const W = 960, H = 240, L = 64, R = 12, T = 12, B = 30;
const scale = computed(() => {
  const vals = months.value.map((m) => m.profit);
  return niceScale(Math.min(0, ...vals), Math.max(0, ...vals));
});
const y = (v: number) => T + ((scale.value.max - v) / (scale.value.max - scale.value.min)) * (H - T - B);
const slot = computed(() => (W - L - R) / Math.max(months.value.length, 1));
const barW = computed(() => Math.min(28, slot.value * 0.6));

// Bars are anchored to the baseline; only the data end is rounded (4px).
function path(i: number, v: number): string {
  const x0 = L + slot.value * i + (slot.value - barW.value) / 2;
  const x1 = x0 + barW.value;
  const base = y(0);
  const end = y(v);
  if (Math.abs(base - end) < 1) return `M${x0},${base - 0.5}H${x1}V${base + 0.5}H${x0}Z`;
  const r = Math.min(4, Math.abs(base - end), barW.value / 2);
  return v >= 0
    ? `M${x0},${base}V${end + r}Q${x0},${end} ${x0 + r},${end}H${x1 - r}Q${x1},${end} ${x1},${end + r}V${base}Z`
    : `M${x0},${base}V${end - r}Q${x0},${end} ${x0 + r},${end}H${x1 - r}Q${x1},${end} ${x1},${end - r}V${base}Z`;
}

const short = (c: number) => {
  const d = Math.abs(c) / 100;
  const s = d >= 1000 ? `${+(d / 1000).toFixed(1)}k` : `${Math.round(d)}`;
  return `${c < 0 ? '−' : ''}$${s}`;
};

const hover = ref<number | null>(null);
const tip = ref({ x: 0, y: 0 });
function move(e: MouseEvent, i: number) {
  const box = (e.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect();
  tip.value = { x: e.clientX - box.left, y: e.clientY - box.top };
  hover.value = i;
}
</script>

<template>
  <div class="viz-root chart">
    <p v-if="!months.length" class="muted">No sales yet.</p>
    <template v-else>
      <div class="wrap">
        <svg :viewBox="`0 0 ${W} ${H}`" role="img" aria-label="Profit by month, bar chart; a table version is below">
          <g v-for="t in scale.ticks" :key="t">
            <line :x1="L" :x2="W - R" :y1="y(t)" :y2="y(t)" class="grid" :class="{ zero: t === 0 }" />
            <text :x="L - 8" :y="y(t)" dy="0.32em" text-anchor="end" class="tick">{{ short(t) }}</text>
          </g>
          <g v-for="(m, i) in months" :key="m.key">
            <path :d="path(i, m.profit)" class="bar" :class="{ dim: hover !== null && hover !== i }" />
            <text :x="L + slot * i + slot / 2" :y="H - 10" text-anchor="middle" class="tick">{{ m.label }}</text>
            <rect :x="L + slot * i" :y="T" :width="slot" :height="H - T - B" fill="transparent"
              @mousemove="move($event, i)" @mouseleave="hover = null" />
          </g>
        </svg>
        <div v-if="hover !== null" class="tip" :style="{ left: tip.x + 12 + 'px', top: tip.y + 12 + 'px' }">
          <strong>{{ months[hover].label }}</strong>
          <div>Profit {{ fmt(months[hover].profit) }}</div>
          <div class="muted">Revenue {{ fmt(months[hover].revenue) }} · {{ months[hover].count }} sale{{ months[hover].count === 1 ? '' : 's' }}</div>
        </div>
      </div>
      <details>
        <summary class="muted">View as table</summary>
        <table>
          <thead><tr><th>Month</th><th class="num">Sales</th><th class="num">Revenue</th><th class="num">Profit</th></tr></thead>
          <tbody>
            <tr v-for="m in months" :key="m.key">
              <td>{{ m.label }}</td><td class="num">{{ m.count }}</td><td class="num">{{ fmt(m.revenue) }}</td><td class="num">{{ fmt(m.profit) }}</td>
            </tr>
          </tbody>
        </table>
      </details>
    </template>
  </div>
</template>

<style scoped>
.viz-root { --series-1: #257de0; --axis: #6b7280; }
@media (prefers-color-scheme: dark) { .viz-root { --series-1: #338ced; --axis: #9aa0a9; } }
.wrap { position: relative; }
svg { width: 100%; height: auto; display: block; }
.grid { stroke: var(--line); stroke-width: 1; }
.grid.zero { stroke: var(--axis); }
.tick { fill: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.bar { fill: var(--series-1); transition: opacity .1s; }
.bar.dim { opacity: .45; }
.tip { position: absolute; pointer-events: none; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: .4rem .6rem; font-size: .85rem; box-shadow: 0 2px 8px rgba(0, 0, 0, .15); white-space: nowrap; z-index: 2; }
details { margin-top: .5rem; }
</style>
