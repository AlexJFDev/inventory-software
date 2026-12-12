<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type Item, type PurchaseDetail } from '../api/client';
import { fmt } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import ItemDialog from '../components/ItemDialog.vue';
import PurchaseForm from '../components/PurchaseForm.vue';

const props = defineProps<{ id: string }>();
const router = useRouter();
const types = useItemTypes();
types.load().catch(() => {});
const p = ref<PurchaseDetail>();
const error = ref('');
const editing = ref(false);
const itemEdit = ref<Item | null>(null);
const addingItem = ref(false);

async function load() {
  error.value = '';
  try { p.value = await api.purchase(Number(props.id)); } catch (e) { error.value = (e as Error).message; }
}
onMounted(load);

async function remove() {
  if (!p.value || !confirm(`Delete this purchase and its ${p.value.item_count} item(s)?`)) return;
  try { await api.deletePurchase(p.value.id); router.replace('/purchases'); } catch (e) { error.value = (e as Error).message; }
}
function itemDone() { itemEdit.value = null; addingItem.value = false; load(); }
</script>

<template>
  <p><RouterLink to="/purchases">← Purchases</RouterLink></p>
  <p v-if="error" class="err">{{ error }}</p>
  <template v-if="p">
    <template v-if="editing">
      <PurchaseForm :purchase="p" @saved="(x) => { p = x; editing = false; }" @cancel="editing = false" />
    </template>
    <template v-else>
      <h1>{{ p.description }}</h1>
      <div class="grid">
        <div>Date<br /><strong>{{ p.date }}</strong></div>
        <div>Paid<br /><strong>{{ fmt(p.paid_cents) }}</strong></div>
        <div>Asking<br /><strong>{{ fmt(p.ask_cents) }}</strong></div>
        <div>Basis sold<br /><strong>{{ fmt(p.basis_sold_cents) }}</strong></div>
        <div>Basis in stock<br /><strong>{{ fmt(p.basis_unsold_cents) }}</strong></div>
        <div v-if="p.basis_discarded_cents">Written off<br /><strong>{{ fmt(p.basis_discarded_cents) }}</strong></div>
      </div>
      <p v-if="p.source || p.seller" class="muted">{{ [p.source, p.seller].filter(Boolean).join(' · ') }}</p>
      <p v-if="p.link"><a :href="p.link" target="_blank" rel="noopener noreferrer">Listing</a></p>
      <p v-if="p.notes" style="white-space: pre-wrap">{{ p.notes }}</p>
      <div class="row">
        <button @click="editing = true">Edit</button>
        <button class="danger" @click="remove">Delete</button>
      </div>

      <h2>Items</h2>
      <div class="row"><button @click="addingItem = true">Add item</button></div>
      <table>
        <thead><tr><th>Type</th><th>Description</th><th class="num">Qty</th><th>Status</th><th class="num">Est. each</th><th class="num">Cost basis</th></tr></thead>
        <tbody>
          <tr v-for="i in p.items" :key="i.id" class="click" @click="itemEdit = i">
            <td>{{ types.label(i.kind) }}</td>
            <td>{{ i.description }}<div v-if="i.serial_number" class="muted">S/N {{ i.serial_number }}</div></td>
            <td class="num">{{ i.quantity }}</td>
            <td><span class="pill" :class="i.status">{{ i.status }}</span></td>
            <td class="num">{{ fmt(i.est_value_cents) }}</td>
            <td class="num">{{ fmt(i.cost_basis_cents) }}</td>
          </tr>
          <tr v-if="!p.items?.length"><td colspan="6" class="muted">No items yet; the price paid isn't attached to anything.</td></tr>
        </tbody>
      </table>
      <ItemDialog v-if="itemEdit" :item="itemEdit" @saved="itemDone" @close="itemEdit = null" />
      <ItemDialog v-if="addingItem" :item="null" :purchase-id="p.id" @saved="itemDone" @close="addingItem = false" />
    </template>
  </template>
</template>
