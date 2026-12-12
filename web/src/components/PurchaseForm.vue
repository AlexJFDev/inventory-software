<script setup lang="ts">
import { reactive, ref } from 'vue';
import { api, type PurchaseDetail, type PurchaseInput } from '../api/client';
import { toCents, toDollars } from '../money';

const props = defineProps<{ purchase?: PurchaseDetail }>();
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
const lines = reactive<{ description: string; quantity: string; est: string }[]>([]);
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
      body.items = lines.filter((l) => l.description.trim()).map((l) => ({
        description: l.description, quantity: Number(l.quantity) || 1, est_value_cents: toCents(l.est) ?? null,
      }));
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
        Items without an estimate get $0 when others have one.
      </p>
      <div class="items-edit">
        <div v-for="(l, i) in lines" :key="i" class="line">
          <label>Description<input v-model="l.description" /></label>
          <label>Qty<input v-model="l.quantity" type="number" min="1" /></label>
          <label>Est. each ($)<input v-model="l.est" inputmode="decimal" /></label>
          <button type="button" class="danger" @click="lines.splice(i, 1)">✕</button>
        </div>
        <div><button type="button" @click="lines.push({ description: '', quantity: '1', est: '' })">+ Add item</button></div>
      </div>
    </template>

    <p v-if="error" class="err">{{ error }}</p>
    <div class="row">
      <button class="primary" :disabled="busy">{{ p ? 'Save changes' : 'Record purchase' }}</button>
      <button type="button" @click="emit('cancel')">Cancel</button>
    </div>
  </form>
</template>
