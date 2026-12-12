<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type Sale } from '../api/client';
import { fmt } from '../money';
import SaleForm from '../components/SaleForm.vue';

const props = defineProps<{ id: string }>();
const router = useRouter();
const s = ref<Sale>();
const error = ref('');
const editing = ref(false);

onMounted(async () => {
  try { s.value = await api.sale(Number(props.id)); } catch (e) { error.value = (e as Error).message; }
});

async function remove() {
  if (!s.value) return;
  if (!confirm('Delete this sale? Its items go back into stock as "held".')) return;
  try { await api.deleteSale(s.value.id); router.replace('/sales'); } catch (e) { error.value = (e as Error).message; }
}
</script>

<template>
  <p><RouterLink to="/sales">← Sales</RouterLink></p>
  <p v-if="error" class="err">{{ error }}</p>
  <template v-if="s">
    <SaleForm v-if="editing" :sale="s" @saved="(x) => { s = x; editing = false; }" @cancel="editing = false" />
    <template v-else>
      <h1>Sale · {{ s.date }}</h1>
      <div class="grid">
        <div>Price<br /><strong>{{ fmt(s.price_cents) }}</strong></div>
        <div>Fees<br /><strong>{{ fmt(s.fees_cents) }}</strong></div>
        <div>Shipping<br /><strong>{{ fmt(s.shipping_cents) }}</strong></div>
        <div>Earnings<br /><strong>{{ fmt(s.earnings_cents) }}</strong></div>
        <div>Cost basis<br /><strong>{{ fmt(s.cost_basis_cents) }}</strong></div>
        <div>Profit<br /><strong :style="{ color: s.profit_cents < 0 ? 'var(--danger)' : 'var(--ok)' }">{{ fmt(s.profit_cents) }}</strong></div>
      </div>
      <p v-if="s.platform" class="muted">{{ s.platform }}</p>
      <p v-if="s.notes" style="white-space: pre-wrap">{{ s.notes }}</p>
      <div class="row">
        <button @click="editing = true">Edit</button>
        <button class="danger" @click="remove">Delete</button>
      </div>
      <p class="muted">To change which items were sold, delete the sale and record it again.</p>
      <h2>Items</h2>
      <table>
        <thead><tr><th>Description</th><th class="num">Qty</th><th>Purchase</th><th class="num">Cost basis</th></tr></thead>
        <tbody>
          <tr v-for="i in s.items" :key="i.id">
            <td>{{ i.description }}</td>
            <td class="num">{{ i.quantity }}</td>
            <td><RouterLink v-if="i.purchase_id" :to="`/purchases/${i.purchase_id}`">#{{ i.purchase_id }}</RouterLink></td>
            <td class="num">{{ fmt(i.cost_basis_cents) }}</td>
          </tr>
        </tbody>
      </table>
    </template>
  </template>
</template>
