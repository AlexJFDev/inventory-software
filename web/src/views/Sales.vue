<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, type Sale } from '../api/client';
import { fmt } from '../money';
import SaleForm from '../components/SaleForm.vue';

const route = useRoute();
const router = useRouter();
const sales = ref<Sale[]>([]);
const error = ref('');
const preselect = Number(route.query.item) || undefined;
const preselectBuild = Number(route.query.build) || undefined;
const creating = ref(preselect !== undefined || preselectBuild !== undefined);

async function load() {
  error.value = '';
  try { sales.value = await api.sales(); } catch (e) { error.value = (e as Error).message; }
}
onMounted(load);

function saved(s: Sale) { router.replace({ path: `/sales/${s.id}` }); }
function cancel() { creating.value = false; router.replace({ name: 'sales' }); }
const names = (s: Sale) => (s.items ?? []).map((i) => (i.quantity > 1 ? `${i.quantity}× ` : '') + i.description).join(', ');
</script>

<template>
  <h1>Sales</h1>
  <SaleForm v-if="creating" :preselect="preselect" :preselect-build="preselectBuild" @saved="saved" @cancel="cancel" />
  <template v-else>
    <div class="row"><button class="primary" @click="creating = true">Record sale</button></div>
    <p v-if="error" class="err">{{ error }}</p>
    <table>
      <thead>
        <tr><th>Date</th><th>Items</th><th class="num">Price</th><th class="num">Fees + ship</th><th class="num">Earnings</th><th class="num">Cost</th><th class="num">Profit</th></tr>
      </thead>
      <tbody>
        <tr v-for="s in sales" :key="s.id" class="click" @click="router.push(`/sales/${s.id}`)">
          <td>{{ s.date }}</td>
          <td>{{ names(s) }}<div class="muted">{{ s.platform }}</div></td>
          <td class="num">{{ fmt(s.price_cents) }}</td>
          <td class="num">{{ fmt((s.fees_cents ?? 0) + (s.shipping_cents ?? 0)) }}</td>
          <td class="num">{{ fmt(s.earnings_cents) }}</td>
          <td class="num">{{ fmt(s.cost_basis_cents) }}</td>
          <td class="num" :style="{ color: s.profit_cents < 0 ? 'var(--danger)' : 'var(--ok)' }">{{ fmt(s.profit_cents) }}</td>
        </tr>
        <tr v-if="!sales.length"><td colspan="7" class="muted">No sales yet.</td></tr>
      </tbody>
    </table>
  </template>
</template>
