<script setup lang="ts">
import { reactive, ref } from 'vue';
import { api, type PurchaseDetail, type PurchaseInput } from '../api/client';
import { toCents, toDollars } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import { hasContent, newItemForm, toItemInput, type ItemForm } from '../itemForm';
import ItemFields from './ItemFields.vue';

const props = defineProps<{ purchase?: PurchaseDetail }>();
const types = useItemTypes();
types.load().catch(() => {});
const emit = defineEmits<{ saved: [p: PurchaseDetail]; cancel: [] }>();

const p = props.purchase;
const f = reactive({
  date: p?.date ?? new Date().toISOString().slice(0, 10),
  description: p?.description ?? '',
  source: p?.source ?? '',
  seller: p?.seller ?? '',
  link: p?.link ?? '',
  ask: toDollars(p?.ask_cents),
  paid: toDollars(p?.paid_cents),
  notes: p?.notes ?? '',
});
const lines = reactive<ItemForm[]>([]);
const error = ref('');
const busy = ref(false);

async function save() {
  error.value = '';
  busy.value = true;
  try {
    const body: PurchaseInput = {
      date: f.date, description: f.description, source: f.source, seller: f.seller, link: f.link,
      ask_cents: toCents(f.ask) ?? null, paid_cents: toCents(f.paid) ?? 0, notes: f.notes,
    };
    if (p) {
      emit('saved', await api.updatePurchase(p.id, body));
    } else {
      body.items = lines.filter(hasContent).map((l) => toItemInput(l, types.byKind.get(l.kind)));
      emit('saved', await api.createPurchase(body));
    }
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
      <label>Date<input v-model="f.date" type="date" required /></label>
      <label style="grid-column: span 2">Description<input v-model="f.description" required /></label>
      <label>Paid ($)<input v-model="f.paid" inputmode="decimal" required /></label>
      <label>Asking ($)<input v-model="f.ask" inputmode="decimal" /></label>
      <label>Source<input v-model="f.source" placeholder="facebook-marketplace" /></label>
      <label>Seller<input v-model="f.seller" /></label>
      <label style="grid-column: span 2">Link<input v-model="f.link" /></label>
      <label style="grid-column: 1 / -1">Notes<textarea v-model="f.notes" /></label>
    </div>

    <template v-if="!p">
      <h3>Items bought</h3>
      <p class="muted">
        The price paid is split across these in proportion to estimate × quantity (or by quantity if no estimates).
        Items without an estimate get $0 when others have one. Blank items are ignored.
      </p>
      <details v-for="(l, i) in lines" :key="i" class="item-card" open>
        <summary>
          <span class="title">{{ types.label(l.kind) }}: {{ l.description || [l.manufacturer, l.model].filter(Boolean).join(' ') || 'new item' }}</span>
          <span class="muted">× {{ l.quantity }}</span>
          <button type="button" class="danger" @click.prevent="lines.splice(i, 1)">Remove</button>
        </summary>
        <ItemFields v-model="lines[i]" />
      </details>
      <div class="row"><button type="button" @click="lines.push(newItemForm())">+ Add item</button></div>
    </template>

    <p v-if="error" class="err">{{ error }}</p>
    <div class="row">
      <button class="primary" :disabled="busy">{{ p ? 'Save changes' : 'Record purchase' }}</button>
      <button type="button" @click="emit('cancel')">Cancel</button>
    </div>
  </form>
</template>
