<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type Item, type ItemInput, type ItemStatus } from '../api/client';
import { fmt, toCents, toDollars } from '../money';

const props = defineProps<{ item: Item | null; purchaseId?: number }>();
const emit = defineEmits<{ saved: []; close: [] }>();

const router = useRouter();
const dlg = ref<HTMLDialogElement>();
const error = ref('');
const busy = ref(false);
const isSold = props.item?.status === 'sold';
const hasPurchase = (props.item?.purchase_id ?? props.purchaseId) != null;
const statuses: ItemStatus[] = ['held', 'in-build', 'listed', 'discarded'];

const f = reactive({
  description: props.item?.description ?? '',
  details: props.item?.details ?? '',
  kind: props.item?.kind ?? 'other',
  condition: props.item?.condition ?? '',
  quantity: String(props.item?.quantity ?? 1),
  status: (props.item?.status ?? 'held') as ItemStatus,
  location: props.item?.location ?? '',
  est: toDollars(props.item?.est_value_cents),
  basis: toDollars(props.item?.cost_basis_cents ?? 0),
});

onMounted(() => dlg.value?.showModal());

async function save() {
  error.value = '';
  busy.value = true;
  try {
    const body: ItemInput = {
      description: f.description, details: f.details, kind: f.kind, condition: f.condition,
      location: f.location, est_value_cents: toCents(f.est) ?? null,
    };
    if (!isSold) { body.quantity = Number(f.quantity); body.status = f.status; }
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
      <div class="grid">
        <label style="grid-column: 1 / -1">Description<input v-model="f.description" required /></label>
        <label style="grid-column: 1 / -1">Details<input v-model="f.details" /></label>
        <label>Kind<input v-model="f.kind" /></label>
        <label>Condition<input v-model="f.condition" /></label>
        <label>Quantity<input v-model="f.quantity" type="number" min="1" :disabled="isSold" /></label>
        <label>Status
          <select v-model="f.status" :disabled="isSold">
            <option v-if="isSold" value="sold">sold</option>
            <option v-for="s in statuses" :key="s" :value="s">{{ s }}</option>
          </select>
        </label>
        <label>Location<input v-model="f.location" /></label>
        <label>Estimate per unit ($)<input v-model="f.est" inputmode="decimal" placeholder="splits the purchase price" /></label>
        <label v-if="!hasPurchase">Cost basis, total ($)<input v-model="f.basis" inputmode="decimal" /></label>
        <label v-else-if="item">Cost basis, total<input :value="fmt(item.cost_basis_cents)" disabled /></label>
      </div>
      <p v-if="isSold" class="muted">Sold items are released by deleting their sale.</p>
      <p v-if="error" class="err">{{ error }}</p>
      <div class="row">
        <button class="primary" :disabled="busy">Save</button>
        <button type="button" @click="dlg?.close()">Cancel</button>
        <button v-if="item && !isSold && item.status !== 'discarded'" type="button"
          @click="router.push({ name: 'sales', query: { item: String(item.id) } })">Sell…</button>
        <span class="grow" />
        <button v-if="item && !isSold" type="button" class="danger" @click="remove">Delete</button>
      </div>
    </form>
  </dialog>
</template>
