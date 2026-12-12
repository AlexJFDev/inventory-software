<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { api, type Item } from '../api/client';
import { fmt } from '../money';
import ItemDialog from '../components/ItemDialog.vue';

const items = ref<Item[]>([]);
const status = ref('');
const q = ref('');
const error = ref('');
const loading = ref(false);
const editing = ref<Item | null>(null);
const adding = ref(false);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    items.value = await api.items({ status: status.value || undefined, q: q.value.trim() || undefined });
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

let timer: ReturnType<typeof setTimeout>;
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });
watch(status, load);
onMounted(load);

function done() { editing.value = null; adding.value = false; load(); }
</script>

<template>
  <h1>Inventory</h1>
  <div class="row">
    <input v-model="q" class="grow" placeholder="Search description or details" />
    <select v-model="status" style="width: auto">
      <option value="">All statuses</option>
      <option>held</option><option>in-build</option><option>listed</option><option>sold</option><option>discarded</option>
    </select>
    <button class="primary" @click="adding = true">Add item</button>
  </div>
  <p v-if="error" class="err">{{ error }}</p>
  <table>
    <thead>
      <tr><th>Description</th><th class="num">Qty</th><th>Status</th><th>Condition</th><th class="num">Est. each</th><th class="num">Cost basis</th><th>Purchase</th></tr>
    </thead>
    <tbody>
      <tr v-for="i in items" :key="i.id" class="click" @click="editing = i">
        <td>{{ i.description }}<div v-if="i.details" class="muted">{{ i.details }}</div></td>
        <td class="num">{{ i.quantity }}</td>
        <td><span class="pill" :class="i.status">{{ i.status }}</span></td>
        <td>{{ i.condition }}</td>
        <td class="num">{{ fmt(i.est_value_cents) }}</td>
        <td class="num">{{ fmt(i.cost_basis_cents) }}</td>
        <td @click.stop>
          <RouterLink v-if="i.purchase_id" :to="`/purchases/${i.purchase_id}`">#{{ i.purchase_id }}</RouterLink>
          <span v-else class="muted">—</span>
        </td>
      </tr>
      <tr v-if="!items.length && !loading"><td colspan="7" class="muted">No items.</td></tr>
    </tbody>
  </table>
  <ItemDialog v-if="editing" :item="editing" @saved="done" @close="editing = null" />
  <ItemDialog v-if="adding" :item="null" @saved="done" @close="adding = false" />
</template>
