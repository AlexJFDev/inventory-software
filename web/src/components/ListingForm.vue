<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api, type Listing, type ListingInput, type ListingStatus } from '../api/client';
import { toCents, toDollars } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import { hasContent, newItemForm, toListingItemInput, type ItemForm } from '../itemForm';
import ItemFields from './ItemFields.vue';

const props = defineProps<{ listing?: Listing }>();
const emit = defineEmits<{ saved: [l: Listing]; cancel: [] }>();

const types = useItemTypes();
const l = props.listing;
const bought = l?.status === 'bought';
const statuses: ListingStatus[] = ['watching', 'planning', 'passed'];
const ready = ref(false);

const f = reactive({
  title: l?.title ?? '',
  link: l?.link ?? '',
  source: l?.source ?? '',
  seller: l?.seller ?? '',
  place: l?.place ?? '',
  distance: l?.distance_miles == null ? '' : String(l.distance_miles),
  ask: toDollars(l?.ask_cents),
  listed: l?.listed_date ?? '',
  viewed: l?.viewed_date ?? new Date().toISOString().slice(0, 10),
  status: (l?.status ?? 'watching') as ListingStatus,
  notes: l?.notes ?? '',
});
const lines = reactive<ItemForm[]>([]);
const error = ref('');
const busy = ref(false);

onMounted(async () => {
  try { await types.load(); } catch (e) { error.value = (e as Error).message; return; }
  for (const i of l?.items ?? []) lines.push(newItemForm(i, types.byKind.get(i.kind)));
  ready.value = true;
});

async function save() {
  error.value = '';
  busy.value = true;
  try {
    const distance = f.distance.trim() === '' ? null : Number(f.distance);
    if (distance !== null && (!Number.isFinite(distance) || distance < 0)) throw new Error('Distance must be a number of miles');
    const body: ListingInput = {
      title: f.title, link: f.link, source: f.source, seller: f.seller, place: f.place,
      distance_miles: distance, ask_cents: toCents(f.ask) ?? null,
      listed_date: f.listed || null, viewed_date: f.viewed || null, notes: f.notes,
    };
    if (!bought) {
      body.status = f.status;
      body.items = lines.filter(hasContent).map((x) => toListingItemInput(x, types.byKind.get(x.kind)));
    }
    emit('saved', l ? await api.updateListing(l.id, body) : await api.createListing(body));
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form @submit.prevent="save">
    <div class="grid">
      <label style="grid-column: 1 / -1">Title<input v-model="f.title" required placeholder="As listed, e.g. Gaming PC RTX 3070 i7-11700F" /></label>
      <label>Asking ($)<input v-model="f.ask" inputmode="decimal" /></label>
      <label>Source
        <input v-model="f.source" list="listing-sources" placeholder="facebook-marketplace" />
        <datalist id="listing-sources"><option>facebook-marketplace</option><option>offerup</option><option>ebay</option><option>craigslist</option></datalist>
      </label>
      <label>Seller<input v-model="f.seller" /></label>
      <label>Place<input v-model="f.place" placeholder="Arlington, VA" /></label>
      <label>Distance (miles)<input v-model="f.distance" inputmode="decimal" /></label>
      <label>Listed on<input v-model="f.listed" type="date" /></label>
      <label>Viewed on<input v-model="f.viewed" type="date" /></label>
      <label v-if="!bought">Status
        <select v-model="f.status"><option v-for="s in statuses" :key="s" :value="s">{{ s }}</option></select>
      </label>
      <label style="grid-column: span 2">Link<input v-model="f.link" /></label>
      <label style="grid-column: 1 / -1">Notes<textarea v-model="f.notes" /></label>
    </div>

    <template v-if="!bought">
      <h3>Components</h3>
      <p class="muted">What's in the listing, by type. The estimate per unit is what you think each is worth; the total is compared with the asking price.</p>
      <template v-if="ready">
        <details v-for="(x, i) in lines" :key="i" class="item-card" open>
          <summary>
            <span class="title">{{ types.label(x.kind) }}: {{ x.description || [x.manufacturer, x.model].filter(Boolean).join(' ') || 'new component' }}</span>
            <span class="muted">× {{ x.quantity }}</span>
            <button type="button" class="danger" @click.prevent="lines.splice(i, 1)">Remove</button>
          </summary>
          <ItemFields v-model="lines[i]" hide-instance />
        </details>
        <div class="row"><button type="button" @click="lines.push(newItemForm())">+ Add component</button></div>
      </template>
    </template>
    <p v-else class="muted">This listing became a purchase, so its components now live there.</p>

    <p v-if="error" class="err">{{ error }}</p>
    <div class="row">
      <button class="primary" :disabled="busy || !ready">{{ l ? 'Save changes' : 'Log listing' }}</button>
      <button type="button" @click="emit('cancel')">Cancel</button>
    </div>
  </form>
</template>
