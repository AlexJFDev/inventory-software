<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, type Listing } from '../api/client';
import { fmt, toCents } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import ListingForm from '../components/ListingForm.vue';

const router = useRouter();
const types = useItemTypes();
const listings = ref<Listing[]>([]);
const error = ref('');
const creating = ref(false);
const loading = ref(false);

const q = ref('');
const status = ref('');
const kind = ref('');
const source = ref('');
const maxAsk = ref('');
const sort = ref('recent');
const sources = ref<string[]>([]);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const max = maxAsk.value.trim() ? toCents(maxAsk.value) : undefined;
    listings.value = await api.listings({
      q: q.value.trim() || undefined, status: status.value || undefined, kind: kind.value || undefined,
      source: source.value || undefined, max_ask_cents: max,
    });
    if (!source.value) sources.value = [...new Set(listings.value.map((x) => x.source).filter((s): s is string => !!s))].sort();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
let timer: ReturnType<typeof setTimeout>;
watch([q, maxAsk], () => { clearTimeout(timer); timer = setTimeout(load, 250); });
watch([status, kind, source], load);
onMounted(() => { types.load().catch(() => {}); load(); });

const num = (v: number | null | undefined, missing: number) => v ?? missing;
const rows = computed(() => {
  const r = [...listings.value];
  if (sort.value === 'ask') r.sort((a, b) => num(a.ask_cents, Infinity) - num(b.ask_cents, Infinity));
  else if (sort.value === 'margin') r.sort((a, b) => num(b.margin_cents, -Infinity) - num(a.margin_cents, -Infinity));
  else if (sort.value === 'distance') r.sort((a, b) => num(a.distance_miles, Infinity) - num(b.distance_miles, Infinity));
  return r;
});

/** "CPU, GPU, Memory ×2": components grouped by type. */
function chips(l: Listing): string[] {
  const by = new Map<string, number>();
  for (const i of l.items) by.set(i.kind, (by.get(i.kind) ?? 0) + i.quantity);
  return [...by].map(([k, n]) => `${types.label(k)}${n > 1 ? ` ×${n}` : ''}`);
}
const marginStyle = (c: number | null | undefined) => (c == null ? {} : { color: c < 0 ? 'var(--danger)' : 'var(--ok)' });
const signed = (c: number | null | undefined) => (c == null ? '—' : `${c > 0 ? '+' : ''}${fmt(c)}`);
</script>

<template>
  <h1>Marketplace</h1>
  <ListingForm v-if="creating" @saved="(l) => router.push(`/marketplace/${l.id}`)" @cancel="creating = false" />
  <template v-else>
    <div class="row">
      <input v-model="q" class="grow" placeholder="Search title, seller, place, notes, model" />
      <select v-model="kind" style="width: auto">
        <option value="">Any component</option>
        <option v-for="t in types.types" :key="t.kind" :value="t.kind">{{ t.label }}</option>
      </select>
      <select v-model="status" style="width: auto">
        <option value="">All statuses</option>
        <option>watching</option><option>planning</option><option>bought</option><option>passed</option>
      </select>
      <select v-model="source" style="width: auto">
        <option value="">Any source</option>
        <option v-for="s in sources" :key="s">{{ s }}</option>
      </select>
      <input v-model="maxAsk" inputmode="decimal" placeholder="Max ask $" style="width: 7rem" />
      <select v-model="sort" style="width: auto">
        <option value="recent">Recently viewed</option>
        <option value="ask">Asking price</option>
        <option value="margin">Best margin</option>
        <option value="distance">Nearest</option>
      </select>
      <button class="primary" @click="creating = true">Log listing</button>
    </div>
    <p v-if="error" class="err">{{ error }}</p>
    <table>
      <thead>
        <tr><th>Listing</th><th>Components</th><th class="num">Ask</th><th class="num">Est. value</th><th class="num">Margin</th><th class="num">Miles</th><th>Status</th></tr>
      </thead>
      <tbody>
        <tr v-for="l in rows" :key="l.id" class="click" @click="router.push(`/marketplace/${l.id}`)">
          <td>{{ l.title }}<div class="muted">{{ [l.source, l.seller, l.place].filter(Boolean).join(' · ') }}</div></td>
          <td>
            <span v-for="c in chips(l)" :key="c" class="pill" style="margin: 0 .25rem .25rem 0">{{ c }}</span>
            <span v-if="!l.items.length" class="muted">—</span>
          </td>
          <td class="num">{{ fmt(l.ask_cents) }}</td>
          <td class="num">{{ fmt(l.est_total_cents) }}<div v-if="l.items_without_est && l.items.length" class="muted">{{ l.items_without_est }} unpriced</div></td>
          <td class="num" :style="marginStyle(l.margin_cents)">{{ signed(l.margin_cents) }}</td>
          <td class="num">{{ l.distance_miles ?? '—' }}</td>
          <td><span class="pill" :class="{ sold: l.status === 'bought' }">{{ l.status }}</span></td>
        </tr>
        <tr v-if="!rows.length && !loading"><td colspan="7" class="muted">No listings match.</td></tr>
      </tbody>
    </table>
  </template>
</template>
