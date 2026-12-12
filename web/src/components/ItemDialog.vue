<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type Item, type ItemStatus } from '../api/client';
import { fmt, toCents } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import { newItemForm, toItemInput, type ItemForm } from '../itemForm';
import ItemFields from './ItemFields.vue';

const props = defineProps<{ item: Item | null; purchaseId?: number }>();
const emit = defineEmits<{ saved: []; close: [] }>();

const router = useRouter();
const types = useItemTypes();
const dlg = ref<HTMLDialogElement>();
const error = ref('');
const busy = ref(false);
const form = ref<ItemForm>();
const isSold = props.item?.status === 'sold';
const hasPurchase = (props.item?.purchase_id ?? props.purchaseId) != null;
const statuses: ItemStatus[] = ['held', 'in-build', 'listed', 'discarded'];

onMounted(async () => {
  dlg.value?.showModal();
  try {
    await types.load();
  } catch (e) {
    error.value = (e as Error).message;
    return;
  }
  form.value = newItemForm(props.item, types.byKind.get((props.item?.kind ?? 'other') as Item['kind']));
});

async function save() {
  if (!form.value) return;
  error.value = '';
  busy.value = true;
  try {
    const f = form.value;
    const body = toItemInput(f, types.byKind.get(f.kind));
    if (isSold) delete body.quantity;
    else body.status = f.status;
    if (!hasPurchase) body.cost_basis_cents = toCents(f.basis) ?? 0;
    if (props.item) await api.updateItem(props.item.id, body);
    else await api.createItem({ ...body, purchase_id: props.purchaseId });
    emit('saved');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

function priceCheck() {
  if (!props.item) return;
  const i = props.item;
  const words = [i.manufacturer, i.model].filter(Boolean).join(' ') || i.description;
  router.push({ name: 'prices', query: { kind: i.kind, q: words } });
}

async function remove() {
  if (!props.item || !confirm(`Delete "${props.item.description}"?`)) return;
  error.value = '';
  try {
    await api.deleteItem(props.item.id);
    emit('saved');
  } catch (e) {
    error.value = (e as Error).message;
  }
}
</script>

<template>
  <dialog ref="dlg" @close="emit('close')">
    <form @submit.prevent="save">
      <h2>{{ item ? 'Edit item' : 'Add item' }}</h2>
      <ItemFields v-if="form" v-model="form" :lock-quantity="isSold">
        <label>Status
          <select v-model="form.status" :disabled="isSold">
            <option v-if="isSold" value="sold">sold</option>
            <option v-for="s in statuses" :key="s" :value="s">{{ s }}</option>
          </select>
        </label>
        <label v-if="!hasPurchase">Cost basis, total ($)<input v-model="form.basis" inputmode="decimal" /></label>
        <label v-else-if="item">Cost basis, total<input :value="fmt(item.cost_basis_cents)" disabled /></label>
      </ItemFields>
      <p v-else-if="!error" class="muted">Loading…</p>
      <p v-if="isSold" class="muted">Sold items are released by deleting their sale.</p>
      <p v-if="error" class="err">{{ error }}</p>
      <div class="row">
        <button class="primary" :disabled="busy || !form">Save</button>
        <button type="button" @click="dlg?.close()">Cancel</button>
        <button v-if="item && !isSold && item.status !== 'discarded'" type="button"
          @click="router.push({ name: 'sales', query: { item: String(item.id) } })">Sell…</button>
        <button v-if="item" type="button" @click="priceCheck">Price check</button>
        <span class="grow" />
        <button v-if="item && !isSold" type="button" class="danger" @click="remove">Delete</button>
      </div>
    </form>
  </dialog>
</template>
