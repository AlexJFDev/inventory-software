<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type Listing, type ListingStatus } from '../api/client';
import { fmt, toCents, toDollars } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import ListingForm from '../components/ListingForm.vue';

const props = defineProps<{ id: string }>();
const router = useRouter();
const types = useItemTypes();
const l = ref<Listing>();
const error = ref('');
const editing = ref(false);
const buying = ref(false);
const buy = ref({ date: new Date().toISOString().slice(0, 10), paid: '' });
const busy = ref(false);

onMounted(async () => {
  types.load().catch(() => {});
  try {
    l.value = await api.listing(Number(props.id));
    buy.value.paid = toDollars(l.value.ask_cents);
  } catch (e) { error.value = (e as Error).message; }
});

async function setStatus(s: ListingStatus) {
  if (!l.value) return;
  try { l.value = await api.updateListing(l.value.id, { status: s }); } catch (e) { error.value = (e as Error).message; }
}
async function remove() {
  if (!l.value || !confirm('Delete this listing?')) return;
  try { await api.deleteListing(l.value.id); router.replace('/marketplace'); } catch (e) { error.value = (e as Error).message; }
}
async function convert() {
  if (!l.value) return;
  error.value = '';
  busy.value = true;
  try {
    const paid = toCents(buy.value.paid);
    if (paid === undefined) throw new Error('Enter the amount you paid');
    const r = await api.convertListing(l.value.id, { date: buy.value.date, paid_cents: paid });
    router.push(`/purchases/${r.purchase.id}`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const marginColor = (c: number | null | undefined) => (c == null ? undefined : c < 0 ? 'var(--danger)' : 'var(--ok)');
</script>

<template>
  <p><RouterLink to="/marketplace">← Marketplace</RouterLink></p>
  <p v-if="error" class="err">{{ error }}</p>
  <template v-if="l">
    <ListingForm v-if="editing" :listing="l" @saved="(x) => { l = x; editing = false; }" @cancel="editing = false" />
    <template v-else>
      <h1>{{ l.title }} <span class="pill" :class="{ sold: l.status === 'bought' }">{{ l.status }}</span></h1>
      <div class="grid">
        <div>Asking<br /><strong>{{ fmt(l.ask_cents) }}</strong></div>
        <div>Est. value<br /><strong>{{ fmt(l.est_total_cents) }}</strong>
          <span v-if="l.items_without_est && l.items.length" class="muted"> ({{ l.items_without_est }} unpriced)</span></div>
        <div>Margin<br /><strong :style="{ color: marginColor(l.margin_cents) }">{{ l.margin_cents == null ? '—' : fmt(l.margin_cents) }}</strong></div>
        <div>Distance<br /><strong>{{ l.distance_miles == null ? '—' : `${l.distance_miles} mi` }}</strong></div>
      </div>
      <p class="muted">{{ [l.source, l.seller, l.place].filter(Boolean).join(' · ') }}
        <template v-if="l.listed_date"> · listed {{ l.listed_date }}</template>
        <template v-if="l.viewed_date"> · viewed {{ l.viewed_date }}</template></p>
      <p v-if="l.link"><a :href="l.link" target="_blank" rel="noopener noreferrer">Open listing ↗</a></p>
      <p v-if="l.notes" style="white-space: pre-wrap">{{ l.notes }}</p>

      <p v-if="l.status === 'bought' && l.purchase_id">Bought: <RouterLink :to="`/purchases/${l.purchase_id}`">see purchase #{{ l.purchase_id }}</RouterLink></p>

      <form v-if="buying" class="item-card" @submit.prevent="convert">
        <strong>Record as a purchase</strong>
        <p class="muted">Its components become the purchase's items, and the price you pay is split across them.</p>
        <div class="grid">
          <label>Date bought<input v-model="buy.date" type="date" required /></label>
          <label>Amount paid ($)<input v-model="buy.paid" inputmode="decimal" required /></label>
        </div>
        <div class="row">
          <button class="primary" :disabled="busy">Create purchase</button>
          <button type="button" @click="buying = false">Cancel</button>
        </div>
      </form>
      <div v-else class="row">
        <button v-if="l.status !== 'bought'" class="primary" @click="buying = true">Bought it…</button>
        <button v-if="l.status === 'watching'" @click="setStatus('planning')">Planning to buy</button>
        <button v-if="l.status === 'planning' || l.status === 'passed'" @click="setStatus('watching')">Back to watching</button>
        <button v-if="l.status === 'watching' || l.status === 'planning'" @click="setStatus('passed')">Pass</button>
        <button @click="editing = true">Edit</button>
        <button class="danger" @click="remove">Delete</button>
      </div>

      <h2>Components</h2>
      <table>
        <thead><tr><th>Type</th><th>Description</th><th class="num">Qty</th><th class="num">Est. each</th><th></th></tr></thead>
        <tbody>
          <tr v-for="i in l.items" :key="i.id">
            <td>{{ types.label(i.kind) }}</td>
            <td>{{ i.description }}
              <div v-if="i.manufacturer || i.model" class="muted">{{ [i.manufacturer, i.model].filter(Boolean).join(' ') }}</div>
              <div v-if="types.describeSpecs(i.kind, i.specs)" class="muted">{{ types.describeSpecs(i.kind, i.specs) }}</div>
              <div v-if="i.condition" class="muted">{{ i.condition }}</div>
              <div v-if="i.details" class="muted">{{ i.details }}</div>
            </td>
            <td class="num">{{ i.quantity }}</td>
            <td class="num">{{ fmt(i.est_value_cents) }}</td>
            <td><RouterLink :to="{ name: 'prices', query: { kind: i.kind, q: [i.manufacturer, i.model].filter(Boolean).join(' ') || i.description } }">Price check</RouterLink></td>
          </tr>
          <tr v-if="!l.items.length"><td colspan="5" class="muted">No components logged. Edit the listing to add what's in it.</td></tr>
        </tbody>
      </table>
    </template>
  </template>
</template>
