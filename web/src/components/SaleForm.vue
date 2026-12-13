<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api, type Item, type Sale, type SaleInput } from '../api/client';
import { fmt, toCents, toDollars } from '../money';

const props = defineProps<{ sale?: Sale; preselect?: number; preselectBuild?: number }>();
const emit = defineEmits<{ saved: [s: Sale]; cancel: [] }>();

const s = props.sale;
const f = reactive({
  date: s?.date ?? new Date().toISOString().slice(0, 10),
  platform: s?.platform ?? '',
  price: toDollars(s?.price_cents),
  fees: toDollars(s?.fees_cents ?? 0),
  shipping: toDollars(s?.shipping_cents ?? 0),
  notes: s?.notes ?? '',
});

const stock = ref<Item[]>([]);
const q = ref('');
const picked = reactive<Record<number, number>>({}); // item id -> units to sell
const error = ref('');
const busy = ref(false);

onMounted(async () => {
  if (s) return;
  try {
    const all = await api.items();
    stock.value = all.filter((i) => i.status !== 'sold' && i.status !== 'discarded');
    if (props.preselect && stock.value.some((i) => i.id === props.preselect)) {
      picked[props.preselect] = stock.value.find((i) => i.id === props.preselect)!.quantity;
    }
    if (props.preselectBuild) {
      for (const i of stock.value) if (i.build_id === props.preselectBuild) picked[i.id] = i.quantity;
    }
  } catch (e) {
    error.value = (e as Error).message;
  }
});

const shown = computed(() => {
  const t = q.value.trim().toLowerCase();
  return stock.value.filter((i) => !t || `${i.description} ${i.details}`.toLowerCase().includes(t) || i.id in picked);
});

function toggle(i: Item) {
  if (i.id in picked) delete picked[i.id];
  else picked[i.id] = i.quantity;
}

// Approximate basis for the units selected (the server splits the row exactly).
const pickedBasis = computed(() =>
  stock.value.filter((i) => i.id in picked)
    .reduce((a, i) => a + Math.round((i.cost_basis_cents * picked[i.id]) / i.quantity), 0));

function money(v: string): number {
  return toCents(v) ?? 0;
}
const preview = computed(() => {
  try {
    const earnings = money(f.price) - money(f.fees) - money(f.shipping);
    return { earnings, profit: earnings - (s ? s.cost_basis_cents : pickedBasis.value) };
  } catch {
    return null;
  }
});

async function save() {
  error.value = '';
  busy.value = true;
  try {
    const body: SaleInput = {
      date: f.date, platform: f.platform, price_cents: money(f.price),
      fees_cents: money(f.fees), shipping_cents: money(f.shipping), notes: f.notes,
    };
    if (s) {
      emit('saved', await api.updateSale(s.id, body));
    } else {
      const ids = Object.keys(picked).map(Number);
      if (!ids.length) throw new Error('Pick at least one item to sell');
      body.items = ids.map((id) => {
        const item = stock.value.find((i) => i.id === id)!;
        const qty = picked[id];
        if (!Number.isInteger(qty) || qty < 1 || qty > item.quantity) throw new Error(`"${item.description}": quantity must be 1–${item.quantity}`);
        return qty < item.quantity ? { item_id: id, quantity: qty } : { item_id: id };
      });
      emit('saved', await api.createSale(body));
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
      <label>Platform<input v-model="f.platform" placeholder="ebay, facebook, local…" /></label>
      <label>Sale price ($)<input v-model="f.price" inputmode="decimal" required /></label>
      <label>Fees ($)<input v-model="f.fees" inputmode="decimal" /></label>
      <label>Shipping ($)<input v-model="f.shipping" inputmode="decimal" /></label>
      <label style="grid-column: 1 / -1">Notes<textarea v-model="f.notes" /></label>
    </div>

    <template v-if="!s">
      <h3>Items sold</h3>
      <input v-model="q" placeholder="Filter stock" style="margin-bottom: .5rem" />
      <table>
        <thead><tr><th></th><th>Description</th><th class="num">In stock</th><th class="num">Selling</th><th class="num">Cost basis</th></tr></thead>
        <tbody>
          <tr v-for="i in shown" :key="i.id" class="click" @click="toggle(i)">
            <td><input type="checkbox" :checked="i.id in picked" style="width: auto" @click.stop="toggle(i)" /></td>
            <td>{{ i.description }}</td>
            <td class="num">{{ i.quantity }}</td>
            <td class="num" @click.stop>
              <input v-if="i.id in picked && i.quantity > 1" v-model.number="picked[i.id]" type="number" min="1" :max="i.quantity" style="width: 5rem" />
              <span v-else-if="i.id in picked">1</span>
            </td>
            <td class="num">{{ fmt(i.cost_basis_cents) }}</td>
          </tr>
          <tr v-if="!shown.length"><td colspan="5" class="muted">Nothing in stock matches.</td></tr>
        </tbody>
      </table>
    </template>

    <p v-if="preview" class="muted">
      Earnings {{ fmt(preview.earnings) }} · Cost {{ fmt(s ? s.cost_basis_cents : pickedBasis) }} ·
      <strong>Profit {{ fmt(preview.profit) }}</strong>
    </p>
    <p v-if="error" class="err">{{ error }}</p>
    <div class="row">
      <button class="primary" :disabled="busy">{{ s ? 'Save changes' : 'Record sale' }}</button>
      <button type="button" @click="emit('cancel')">Cancel</button>
    </div>
  </form>
</template>
