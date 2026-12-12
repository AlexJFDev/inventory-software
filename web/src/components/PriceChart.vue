<script setup lang="ts">
import { computed, ref } from 'vue';
import type { CompHit, Stats } from '../api/client';
import { fmt } from '../money';
import { niceScale, shortMoney } from '../chartUtils';

const props = defineProps<{ comps: CompHit[]; stats: Stats | null }>();

const W = 960, H = 260, L = 64, R = 70, T = 12, B = 30;
const DAY = 86_400_000;

const t = (c: CompHit) => Date.parse(c.retrieved_date);
const domain = computed(() => {
  const ts = props.comps.map(t);
  let lo = Math.min(...ts);
  let hi = Math.max(...ts);
  if (hi - lo < 6 * DAY) { lo -= 3 * DAY; hi += 3 * DAY; } // a single day still gets room
  return { lo, hi };
});
const yScale = computed(() => {
  const ps = props.comps.map((c) => c.unit_price_cents);
  if (props.stats) ps.push(props.stats.mean_cents);
  return niceScale(Math.min(0, ...ps) === 0 ? 0 : Math.min(...ps), Math.max(...ps));
});
const x = (ms: number) => L + ((ms - domain.value.lo) / (domain.value.hi - domain.value.lo)) * (W - L - R);
const y = (v: number) => T + ((yScale.value.max - v) / (yScale.value.max - yScale.value.min)) * (H - T - B);

const xTicks = computed(() => {
  const n = 5;
  return Array.from({ length: n }, (_, i) => domain.value.lo + ((domain.value.hi - domain.value.lo) * i) / (n - 1));
});
const dateLabel = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

const hover = ref<CompHit | null>(null);
const tip = ref({ x: 0, y: 0 });
function move(e: MouseEvent, c: CompHit) {
  const box = (e.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect();
  tip.value = { x: e.clientX - box.left, y: e.clientY - box.top };
  hover.value = c;
}
</script>

<template>
  <div class="viz-root">
    <div class="legend muted">
      <span><svg width="12" height="12"><circle cx="6" cy="6" r="5" class="dot" /></svg> sold</span>
      <span><svg width="12" height="12"><rect x="2.5" y="2.5" width="7" height="7" transform="rotate(45 6 6)" class="dot" /></svg> asking</span>
      <span><svg width="12" height="12"><circle cx="6" cy="6" r="4.5" class="dot off" /></svg> not counted</span>
      <span v-if="stats"><svg width="18" height="12"><line x1="0" x2="18" y1="6" y2="6" class="mean" /></svg> average</span>
      <span v-if="stats"><svg width="12" height="12"><rect x="0" y="2" width="12" height="8" class="band" /></svg> middle half</span>
    </div>
    <div class="wrap">
      <svg :viewBox="`0 0 ${W} ${H}`" role="img" aria-label="Unit prices of the matching comps over the date retrieved; a table version is below">
        <g v-for="v in yScale.ticks" :key="v">
          <line :x1="L" :x2="W - R" :y1="y(v)" :y2="y(v)" class="grid" />
          <text :x="L - 8" :y="y(v)" dy="0.32em" text-anchor="end" class="tick">{{ shortMoney(v) }}</text>
        </g>
        <text v-for="ms in xTicks" :key="ms" :x="x(ms)" :y="H - 10" text-anchor="middle" class="tick">{{ dateLabel(ms) }}</text>
        <rect v-if="stats" :x="L" :width="W - L - R" :y="y(stats.p75_cents)" :height="Math.max(1, y(stats.p25_cents) - y(stats.p75_cents))" class="band" />
        <template v-if="stats">
          <line :x1="L" :x2="W - R" :y1="y(stats.mean_cents)" :y2="y(stats.mean_cents)" class="mean" />
          <text :x="W - R + 6" :y="y(stats.mean_cents)" dy="0.32em" class="meanlabel">avg {{ shortMoney(stats.mean_cents) }}</text>
        </template>
        <g v-for="c in comps" :key="c.id" @mousemove="move($event, c)" @mouseleave="hover = null">
          <circle v-if="c.price_type === 'sold'" :cx="x(t(c))" :cy="y(c.unit_price_cents)" :r="c.included ? 5 : 4.5" class="dot" :class="{ off: !c.included }" />
          <rect v-else :x="x(t(c)) - 4" :y="y(c.unit_price_cents) - 4" width="8" height="8"
            :transform="`rotate(45 ${x(t(c))} ${y(c.unit_price_cents)})`" class="dot" :class="{ off: !c.included }" />
          <circle :cx="x(t(c))" :cy="y(c.unit_price_cents)" r="11" fill="transparent" />
        </g>
      </svg>
      <div v-if="hover" class="tip" :style="{ left: tip.x + 12 + 'px', top: tip.y + 12 + 'px' }">
        <strong>{{ fmt(hover.unit_price_cents) }}</strong> <span class="muted">{{ hover.price_type }}</span>
        <div>{{ hover.description || [hover.manufacturer, hover.model].filter(Boolean).join(' ') }}</div>
        <div class="muted">{{ hover.retrieved_date }} · {{ hover.age_days }} days ago<template v-if="hover.source"> · {{ hover.source }}</template></div>
        <div v-if="!hover.included" class="muted">{{ hover.excluded ? 'excluded by you' : 'outlier, not counted' }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.viz-root { --series-1: #257de0; --axis: #6b7280; }
@media (prefers-color-scheme: dark) { .viz-root { --series-1: #338ced; --axis: #9aa0a9; } }
.legend { display: flex; gap: 1rem; flex-wrap: wrap; font-size: .8rem; margin-bottom: .25rem; }
.legend span { display: inline-flex; align-items: center; gap: .3rem; }
.wrap { position: relative; }
svg { width: 100%; height: auto; display: block; }
.grid { stroke: var(--line); stroke-width: 1; }
.tick { fill: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.band { fill: var(--series-1); opacity: .1; }
.mean { stroke: var(--axis); stroke-width: 1.5; stroke-dasharray: 5 4; }
.meanlabel { fill: var(--muted); font-size: 11px; }
.dot { fill: var(--series-1); stroke: var(--bg); stroke-width: 2; }
.dot.off { fill: var(--bg); stroke: var(--axis); stroke-width: 1.5; }
.tip { position: absolute; pointer-events: none; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: .4rem .6rem; font-size: .85rem; box-shadow: 0 2px 8px rgba(0, 0, 0, .15); max-width: 22rem; z-index: 2; }
</style>
