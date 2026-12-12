<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, type Comp, type CompHit, type CompQuery, type ItemKind, type PriceCheck, type PriceType } from '../api/client';
import { fmt } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import { toForm, type SpecForm } from '../specs';
import CompForm from '../components/CompForm.vue';
import PriceChart from '../components/PriceChart.vue';
import SpecFields from '../components/SpecFields.vue';

const route = useRoute();
const types = useItemTypes();

const f = reactive({
  kind: '' as ItemKind | '',
  q: '',
  manufacturer: '',
  condition: '',
  priceType: '' as PriceType | '',
  source: '',
  days: '',
  ignoreOutliers: false,
});
const specs = ref<SpecForm>({});
const excluded = ref<number[]>([]);
const result = ref<PriceCheck>();
const error = ref('');
const loading = ref(false);
const editing = ref<Comp | null>(null);
const adding = ref(false);

const typeDef = computed(() => (f.kind ? types.byKind.get(f.kind) : undefined));

// Specs typed for one type are set aside when you switch type and come back if you switch back.
const stash = new Map<string, SpecForm>();
watch(() => f.kind, (next, prev) => {
  stash.set(prev, specs.value);
  specs.value = stash.get(next) ?? toForm(next ? types.byKind.get(next) : undefined, undefined);
});

/** "8" exact, "8-16" range, "8+" minimum. */
function numberFilter(raw: string): number | { min?: number; max?: number } {
  const t = raw.trim();
  const n = '(\\d+(?:\\.\\d+)?)';
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`^${n}$`).exec(t))) return Number(m[1]);
  if ((m = new RegExp(`^${n}\\s*-\\s*${n}$`).exec(t))) return { min: Number(m[1]), max: Number(m[2]) };
  if ((m = new RegExp(`^${n}\\s*\\+$`).exec(t))) return { min: Number(m[1]) };
  throw new Error(`"${raw}" isn't a number, a range like 8-16, or a minimum like 8+`);
}

function buildQuery(): CompQuery {
  const q: CompQuery = {};
  if (f.kind) q.kind = f.kind;
  if (f.q.trim()) q.q = f.q.trim();
  if (f.manufacturer.trim()) q.manufacturer = f.manufacturer.trim();
  if (f.condition.trim()) q.condition = f.condition.trim();
  if (f.priceType) q.price_type = f.priceType;
  if (f.source.trim()) q.source = f.source.trim();
  if (f.days) q.days = Number(f.days);
  if (f.ignoreOutliers) q.ignore_outliers = true;
  if (excluded.value.length) q.exclude_ids = excluded.value;
  if (typeDef.value) {
    const s: NonNullable<CompQuery['specs']> = {};
    for (const fd of typeDef.value.fields) {
      const v = (specs.value[fd.key] ?? '').trim();
      if (!v) continue;
      s[fd.key] = fd.type === 'number' ? numberFilter(v) : fd.type === 'boolean' ? v === 'yes' : v;
    }
    if (Object.keys(s).length) q.specs = s;
  }
  return q;
}

let seq = 0;
async function run() {
  const mine = ++seq;
  error.value = '';
  loading.value = true;
  try {
    const r = await api.priceCheck(buildQuery());
    if (mine === seq) result.value = r; // ignore answers that arrive after a newer request
  } catch (e) {
    if (mine === seq) error.value = (e as Error).message;
  } finally {
    if (mine === seq) loading.value = false;
  }
}
let timer: ReturnType<typeof setTimeout>;
const later = () => { clearTimeout(timer); timer = setTimeout(run, 300); };
watch([f, specs, excluded], later, { deep: true });

onMounted(async () => {
  try { await types.load(); } catch (e) { error.value = (e as Error).message; }
  // Arriving from "Price check" on an item or listing component: ?kind=&q=&manufacturer=
  const q = route.query;
  if (typeof q.kind === 'string' && types.byKind.has(q.kind as ItemKind)) f.kind = q.kind as ItemKind;
  if (typeof q.q === 'string') f.q = q.q;
  if (typeof q.manufacturer === 'string') f.manufacturer = q.manufacturer;
  await nextTick();
  clearTimeout(timer);
  run();
});

function clearFilters() {
  Object.assign(f, { kind: '', q: '', manufacturer: '', condition: '', priceType: '', source: '', days: '', ignoreOutliers: false });
  specs.value = {};
  excluded.value = [];
}

async function applyFacet(name: string, value: string) {
  if (name === 'manufacturer') f.manufacturer = value;
  else if (name === 'condition') f.condition = value;
  else if (name === 'price_type') f.priceType = value as PriceType;
  else if (name === 'source') f.source = value;
  else if (name === 'kind') f.kind = value as ItemKind;
  else if (name.startsWith('spec.')) {
    if (!f.kind && result.value?.comps[0]) { f.kind = result.value.comps[0].kind as ItemKind; await nextTick(); }
    specs.value = { ...specs.value, [name.slice(5)]: value };
  }
}

const facetLabel = (name: string) => {
  if (name.startsWith('spec.')) return typeDef.value?.fields.find((x) => x.key === name.slice(5))?.label
    ?? types.byKind.get((result.value?.comps[0]?.kind ?? '') as ItemKind)?.fields.find((x) => x.key === name.slice(5))?.label ?? name.slice(5);
  return { manufacturer: 'Manufacturer', condition: 'Condition', price_type: 'Price type', source: 'Source', kind: 'Type' }[name] ?? name;
};
const facetValue = (name: string, v: string) => (name === 'kind' ? types.label(v) : v);
const facetEntries = computed(() => Object.entries(result.value?.facets ?? {}));

const age = (d: string | null | undefined) => (d ? Math.max(0, Math.floor((Date.now() - Date.parse(d)) / 86_400_000)) : null);
const pct = (n: number | null | undefined) => (n == null ? '' : `${n > 0 ? '+' : ''}${n}%`);

const notices = computed(() => {
  const r = result.value;
  const out: string[] = [];
  if (!r || !r.stats) return out;
  if (r.included < 3) out.push(`Only ${r.included} comp${r.included === 1 ? '' : 's'} counted, so treat this as a rough guide.`);
  const { sold, asking } = r.by_price_type;
  if (sold && asking) out.push(`Mixes sold and asking prices: sold averages ${fmt(sold.mean_cents)} (${sold.n}), asking ${fmt(asking.mean_cents)} (${asking.n}). Filter by price type to separate them.`);
  const outliers = r.comps.filter((c) => c.outlier).length;
  if (outliers && !f.ignoreOutliers) out.push(`${outliers} comp${outliers === 1 ? ' looks' : 's look'} like outlier${outliers === 1 ? '' : 's'} (open dots). Tick "Ignore outliers" to leave ${outliers === 1 ? 'it' : 'them'} out.`);
  const stale = age(r.newest_date);
  if (stale !== null && stale > 60) out.push(`The newest comp is ${stale} days old.`);
  return out;
});

function toggle(c: CompHit) {
  excluded.value = c.excluded ? excluded.value.filter((x) => x !== c.id) : [...excluded.value, c.id];
}
function done() { editing.value = null; adding.value = false; run(); }
</script>

<template>
  <h1>Price check</h1>
  <div class="row">
    <span class="muted grow">Add what you see for sale or sold, then ask what something is worth. Filter as broadly or narrowly as you like.</span>
    <button class="primary" @click="adding = true">Add comp</button>
  </div>

  <div class="item-card" style="margin-bottom: 1rem">
    <div class="grid">
      <label>Type
        <select v-model="f.kind">
          <option value="">Any type</option>
          <option v-for="t in types.types" :key="t.kind" :value="t.kind">{{ t.label }}</option>
        </select>
      </label>
      <label>Search words
        <input v-model="f.q" placeholder="rtx 4060 ti   (-word excludes)" />
      </label>
      <label>Manufacturer<input v-model="f.manufacturer" placeholder="Gigabyte" /></label>
      <SpecFields v-model="specs" :type="typeDef" />
      <label>How recent
        <select v-model="f.days">
          <option value="">Any time</option>
          <option v-for="d in [7, 14, 30, 60, 90, 180, 365]" :key="d" :value="String(d)">Last {{ d }} days</option>
        </select>
      </label>
      <label>Price type
        <select v-model="f.priceType"><option value="">Sold and asking</option><option value="sold">Sold only</option><option value="asking">Asking only</option></select>
      </label>
      <label>Source<input v-model="f.source" placeholder="ebay" /></label>
      <label>Condition<input v-model="f.condition" placeholder="Used" /></label>
    </div>
    <div class="row" style="margin: 0">
      <label style="display: inline-flex; gap: .4rem; align-items: center">
        <input v-model="f.ignoreOutliers" type="checkbox" style="width: auto" /> Ignore outliers
      </label>
      <span v-if="excluded.length" class="muted">{{ excluded.length }} comp{{ excluded.length === 1 ? '' : 's' }} excluded by you
        <button class="link" @click="excluded = []">reset</button></span>
      <span class="grow" />
      <span v-if="typeDef && typeDef.fields.some((x) => x.type === 'number')" class="muted">Number fields: 8, 8-16 or 8+</span>
      <button @click="clearFilters">Clear filters</button>
    </div>
  </div>

  <p v-if="error" class="err">{{ error }}</p>

  <template v-if="result">
    <template v-if="result.stats">
      <div class="tiles">
        <div class="tile"><span class="label">Average</span><span class="value">{{ fmt(result.stats.mean_cents) }}</span>
          <span class="sub">per unit · median {{ fmt(result.stats.median_cents) }}</span></div>
        <div class="tile"><span class="label">Middle half</span><span class="value">{{ fmt(result.stats.p25_cents) }}–{{ fmt(result.stats.p75_cents) }}</span>
          <span class="sub">25th to 75th percentile</span></div>
        <div class="tile"><span class="label">Full range</span><span class="value">{{ fmt(result.stats.min_cents) }}–{{ fmt(result.stats.max_cents) }}</span>
          <span class="sub">spread ±{{ fmt(result.stats.stddev_cents) }} (std dev)</span></div>
        <div class="tile"><span class="label">Comps counted</span><span class="value">{{ result.included }}<span v-if="result.matched !== result.included" class="of"> of {{ result.matched }}</span></span>
          <span class="sub">newest {{ age(result.newest_date) }} days ago · oldest {{ age(result.oldest_date) }}</span></div>
        <div v-if="result.trend.change_pct !== null" class="tile"><span class="label">Last 30 days</span>
          <span class="value">{{ fmt(result.trend.last_30d?.mean_cents) }}</span>
          <span class="sub">{{ pct(result.trend.change_pct) }} vs {{ fmt(result.trend.before?.mean_cents) }} before ({{ result.trend.last_30d?.n }} vs {{ result.trend.before?.n }} comps)</span></div>
      </div>
      <p v-for="n in notices" :key="n" class="muted notice">⚠ {{ n }}</p>

      <section>
        <h2>Prices over time</h2>
        <PriceChart :comps="result.comps" :stats="result.stats" />
      </section>

      <section v-if="facetEntries.length">
        <h2>Narrow by <span class="muted" style="font-weight: 400">(click to filter; shows how many comps and their average)</span></h2>
        <div v-for="[name, values] in facetEntries" :key="name" class="facet">
          <span class="name">{{ facetLabel(name) }}</span>
          <button v-for="v in values" :key="v.value" class="chip" @click="applyFacet(name, v.value)">
            {{ facetValue(name, v.value) }} <span class="muted">· {{ v.count }} · {{ fmt(v.mean_cents) }}</span>
          </button>
        </div>
      </section>
    </template>
    <p v-else class="muted">{{ result.matched ? 'Every matching comp is excluded.' : 'No comps match. Try fewer filters, or add some comps.' }}</p>

    <section v-if="result.comps.length">
      <h2>Comps <span class="muted" style="font-weight: 400">({{ result.matched }} matching<template v-if="result.truncated">, showing 500</template>)</span></h2>
      <table>
        <thead>
          <tr><th>Use</th><th>Retrieved</th><th>Comp</th><th class="num">Qty</th><th class="num">Unit price</th><th>Type</th><th>Source</th><th class="num">vs avg</th></tr>
        </thead>
        <tbody>
          <tr v-for="c in result.comps" :key="c.id" class="click" :class="{ off: !c.included }" @click="editing = c">
            <td @click.stop><input type="checkbox" :checked="c.included" :disabled="c.outlier && f.ignoreOutliers" style="width: auto" :title="c.outlier && f.ignoreOutliers ? 'Auto-ignored outlier' : 'Count this comp'" @change="toggle(c)" /></td>
            <td>{{ c.retrieved_date }}<div class="muted">{{ c.age_days }}d ago</div></td>
            <td>{{ c.description || [c.manufacturer, c.model].filter(Boolean).join(' ') }}
              <div class="muted">{{ [types.label(c.kind), c.description ? [c.manufacturer, c.model].filter(Boolean).join(' ') : '', c.condition].filter(Boolean).join(' · ') }}</div>
              <div v-if="types.describeSpecs(c.kind, c.specs)" class="muted">{{ types.describeSpecs(c.kind, c.specs) }}</div>
            </td>
            <td class="num">{{ c.quantity }}</td>
            <td class="num">{{ fmt(c.unit_price_cents) }}<div v-if="c.quantity > 1" class="muted">{{ fmt(c.price_cents) }} total</div></td>
            <td><span class="pill">{{ c.price_type }}</span><span v-if="c.outlier" class="pill" style="margin-left: .25rem">outlier</span></td>
            <td @click.stop>
              <a v-if="c.url" :href="c.url" target="_blank" rel="noopener noreferrer">{{ c.source || 'link' }} ↗</a>
              <template v-else>{{ c.source }}</template>
            </td>
            <td class="num">{{ c.vs_mean_pct == null ? '—' : pct(c.vs_mean_pct) }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </template>
  <p v-else-if="loading" class="muted">Loading…</p>

  <CompForm v-if="adding" :comp="null" :prefill="{ kind: f.kind || undefined, manufacturer: f.manufacturer || undefined }" @saved="done" @close="done" />
  <CompForm v-if="editing" :comp="editing" @saved="done" @close="editing = null" />
</template>

<style scoped>
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: .75rem; margin-bottom: 1rem; }
.tile { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: .75rem 1rem; display: flex; flex-direction: column; gap: .15rem; }
.tile .label { color: var(--muted); font-size: .85rem; }
.tile .value { font-size: 1.5rem; font-weight: 600; font-variant-numeric: tabular-nums; }
.tile .of { font-size: 1rem; font-weight: 400; color: var(--muted); }
.tile .sub { color: var(--muted); font-size: .8rem; }
.notice { margin: .25rem 0; }
section { margin-bottom: 1.5rem; }
h2 { font-size: 1.05rem; margin: 0 0 .5rem; }
.facet { display: flex; flex-wrap: wrap; gap: .35rem; align-items: center; margin-bottom: .5rem; }
.facet .name { width: 8rem; color: var(--muted); font-size: .85rem; }
.chip { padding: .15rem .6rem; border-radius: 999px; font-size: .85rem; }
tr.off td:not(:first-child) { opacity: .55; }
</style>
