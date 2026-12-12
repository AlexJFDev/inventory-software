<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api, type Comp, type CompInput, type ItemKind, type PriceType } from '../api/client';
import { toCents, toDollars } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import { fromForm, toForm, type SpecForm } from '../specs';
import SpecFields from './SpecFields.vue';

/** Add or edit one price comp. When adding, "Save & add another" keeps the product so a run of comps is quick. */
const props = defineProps<{ comp: Comp | null; prefill?: { kind?: string; manufacturer?: string; model?: string } }>();
const emit = defineEmits<{ saved: []; close: [] }>();

const types = useItemTypes();
const dlg = ref<HTMLDialogElement>();
const error = ref('');
const notice = ref('');
const busy = ref(false);
const ready = ref(false);
const c = props.comp;

const f = reactive({
  kind: (c?.kind ?? props.prefill?.kind ?? 'other') as ItemKind,
  manufacturer: c?.manufacturer ?? props.prefill?.manufacturer ?? '',
  model: c?.model ?? props.prefill?.model ?? '',
  description: c?.description ?? '',
  condition: c?.condition ?? '',
  price: toDollars(c?.price_cents),
  quantity: String(c?.quantity ?? 1),
  priceType: (c?.price_type ?? 'sold') as PriceType,
  source: c?.source ?? '',
  url: c?.url ?? '',
  date: c?.retrieved_date ?? new Date().toISOString().slice(0, 10),
  notes: c?.notes ?? '',
});
const specs = ref<SpecForm>({});
const typeDef = computed(() => types.byKind.get(f.kind));

onMounted(async () => {
  dlg.value?.showModal();
  try { await types.load(); } catch (e) { error.value = (e as Error).message; return; }
  specs.value = toForm(typeDef.value, c?.specs);
  ready.value = true;
});

const stash = new Map<string, SpecForm>();
watch(() => f.kind, (next, prev) => {
  if (!ready.value) return;
  stash.set(prev, specs.value);
  specs.value = stash.get(next) ?? toForm(types.byKind.get(next), undefined);
});

function body(): CompInput {
  const price = toCents(f.price);
  if (price === undefined) throw new Error('Enter the price');
  const quantity = Number(f.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a whole number, 1 or more');
  return {
    kind: f.kind, manufacturer: f.manufacturer, model: f.model, description: f.description,
    specs: fromForm(typeDef.value, specs.value), condition: f.condition, price_cents: price, quantity,
    price_type: f.priceType, source: f.source, url: f.url, retrieved_date: f.date, notes: f.notes,
  };
}

async function save(another: boolean) {
  error.value = '';
  notice.value = '';
  busy.value = true;
  try {
    const b = body();
    if (c) await api.updateComp(c.id, b);
    else await api.createComp(b);
    if (another) {
      notice.value = 'Saved. Same product, next comp:';
      f.price = ''; f.url = ''; f.description = ''; f.notes = '';
    } else emit('saved');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function remove() {
  if (!c || !confirm('Delete this comp?')) return;
  try { await api.deleteComp(c.id); emit('saved'); } catch (e) { error.value = (e as Error).message; }
}
</script>

<template>
  <dialog ref="dlg" @close="emit('close')">
    <form @submit.prevent="save(false)">
      <h2>{{ comp ? 'Edit comp' : 'Add price comp' }}</h2>
      <div v-if="ready" class="grid">
        <label>Type
          <select v-model="f.kind"><option v-for="t in types.types" :key="t.kind" :value="t.kind">{{ t.label }}</option></select>
        </label>
        <label>Manufacturer<input v-model="f.manufacturer" placeholder="Gigabyte, Crucial…" /></label>
        <label>Model<input v-model="f.model" placeholder="RTX 4060 Ti" /></label>
        <label style="grid-column: 1 / -1">Title as listed<input v-model="f.description" /></label>
        <SpecFields v-model="specs" :type="typeDef" />
        <label>Condition<input v-model="f.condition" placeholder="Used, New, For parts…" /></label>
        <label>Price ($)<input v-model="f.price" inputmode="decimal" required /></label>
        <label>Units in that price<input v-model="f.quantity" type="number" min="1" /></label>
        <label>Price is
          <select v-model="f.priceType"><option value="sold">a sold price</option><option value="asking">an asking price</option></select>
        </label>
        <label>Source<input v-model="f.source" list="comp-sources" placeholder="ebay" />
          <datalist id="comp-sources"><option>ebay</option><option>facebook-marketplace</option><option>offerup</option><option>craigslist</option></datalist>
        </label>
        <label>Date retrieved<input v-model="f.date" type="date" required /></label>
        <label style="grid-column: 1 / -1">Link<input v-model="f.url" /></label>
        <label style="grid-column: 1 / -1">Notes<textarea v-model="f.notes" /></label>
      </div>
      <p v-else-if="!error" class="muted">Loading…</p>
      <p v-if="notice" class="muted">{{ notice }}</p>
      <p v-if="error" class="err">{{ error }}</p>
      <div class="row">
        <button class="primary" :disabled="busy || !ready">Save</button>
        <button v-if="!comp" type="button" :disabled="busy || !ready" @click="save(true)">Save &amp; add another</button>
        <button type="button" @click="dlg?.close()">Cancel</button>
        <span class="grow" />
        <button v-if="comp" type="button" class="danger" @click="remove">Delete</button>
      </div>
    </form>
  </dialog>
</template>
