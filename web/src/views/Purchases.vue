<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type Purchase } from '../api/client';
import { fmt } from '../money';
import PurchaseForm from '../components/PurchaseForm.vue';

const router = useRouter();
const purchases = ref<Purchase[]>([]);
const error = ref('');
const creating = ref(false);

async function load() {
  error.value = '';
  try { purchases.value = await api.purchases(); } catch (e) { error.value = (e as Error).message; }
}
onMounted(load);
</script>

<template>
  <h1>Purchases</h1>
  <template v-if="creating">
    <PurchaseForm @saved="(p) => router.push(`/purchases/${p.id}`)" @cancel="creating = false" />
  </template>
  <template v-else>
    <div class="row"><button class="primary" @click="creating = true">New purchase</button></div>
    <p v-if="error" class="err">{{ error }}</p>
    <table>
      <thead>
        <tr><th>Date</th><th>Description</th><th class="num">Paid</th><th class="num">Items</th><th class="num">Basis sold</th><th class="num">Basis in stock</th></tr>
      </thead>
      <tbody>
        <tr v-for="p in purchases" :key="p.id" class="click" @click="router.push(`/purchases/${p.id}`)">
          <td>{{ p.date }}</td>
          <td>{{ p.description }}<div class="muted">{{ p.source }}</div></td>
          <td class="num">{{ fmt(p.paid_cents) }}</td>
          <td class="num">{{ p.item_count }}</td>
          <td class="num">{{ fmt(p.basis_sold_cents) }}</td>
          <td class="num">{{ fmt(p.basis_unsold_cents) }}</td>
        </tr>
        <tr v-if="!purchases.length"><td colspan="6" class="muted">No purchases yet.</td></tr>
      </tbody>
    </table>
  </template>
</template>
