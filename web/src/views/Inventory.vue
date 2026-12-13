<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { api, type Item } from '../api/client';
import { fmt } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import ItemDialog from '../components/ItemDialog.vue';

const types = useItemTypes();
const items = ref<Item[]>([]);
const kind = ref('');
const ALL_STATUSES = ['held', 'in-build', 'listed', 'sold', 'discarded'];
const statuses = ref<string[]>(['held', 'in-build', 'listed']);
const q = ref('');
const error = ref('');
const loading = ref(false);
const editing = ref<Item | null>(null);
const adding = ref(false);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const all = await api.items({ kind: kind.value || undefined, q: q.value.trim() || undefined });
    items.value = all.filter((i) => statuses.value.includes(i.status));
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

let timer: ReturnType<typeof setTimeout>;
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });
watch([statuses, kind], load);
onMounted(() => { types.load().catch(() => {}); load(); });

function done() { editing.value = null; adding.value = false; load(); }
</script>

<template>
  <h1>Inventory</h1>
  <div class="row">
    <input v-model="q" class="grow" placeholder="Search description, model, serial number, notes" />
    <select v-model="kind" style="width: auto">
      <option value="">All types</option>
      <option v-for="t in types.types" :key="t.kind" :value="t.kind">{{ t.label }}</option>
    </select>
    <details class="multi">
      <summary>Status: {{ statuses.length === ALL_STATUSES.length ? 'all' : statuses.length ? statuses.join(', ') : 'none' }}</summary>
      <div class="menu">
        <label v-for="s in ALL_STATUSES" :key="s" class="check">
          <input type="checkbox" :value="s" v-model="statuses" /> {{ s }}
        </label>
      </div>
    </details>
    <button class="primary" @click="adding = true">Add item</button>
  </div>
  <p v-if="error" class="err">{{ error }}</p>
  <table>
    <thead>
      <tr><th>Type</th><th>Description</th><th class="num">Qty</th><th>Status</th><th>Condition</th><th class="num">Est. each</th><th class="num">Cost basis</th><th>Purchase</th></tr>
    </thead>
    <tbody>
      <tr v-for="i in items" :key="i.id" class="click" @click="editing = i">
        <td>{{ types.label(i.kind) }}</td>
        <td>{{ i.description }}
          <div v-if="i.manufacturer || i.model || i.serial_number" class="muted">
            {{ [i.manufacturer, i.model].filter(Boolean).join(' ') }}<template v-if="i.serial_number"> · S/N {{ i.serial_number }}</template>
          </div>
        </td>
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
      <tr v-if="!items.length && !loading"><td colspan="8" class="muted">No items.</td></tr>
    </tbody>
  </table>
  <ItemDialog v-if="editing" :item="editing" @saved="done" @close="editing = null" />
  <ItemDialog v-if="adding" :item="null" @saved="done" @close="adding = false" />
</template>
