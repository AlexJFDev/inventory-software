<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type BuildDetail, type Item } from '../api/client';
import { fmt } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import BuildForm from '../components/BuildForm.vue';
import ItemDialog from '../components/ItemDialog.vue';

const props = defineProps<{ id: string }>();
const router = useRouter();
const types = useItemTypes();
types.load().catch(() => {});
const b = ref<BuildDetail>();
const error = ref('');
const editing = ref(false);
const itemEdit = ref<Item | null>(null);

const picking = ref(false);
const stock = ref<Item[]>([]);
const q = ref('');
const picked = ref<number[]>([]);

async function load() {
  error.value = '';
  try { b.value = await api.build(Number(props.id)); } catch (e) { error.value = (e as Error).message; }
}
onMounted(load);

async function remove() {
  if (!b.value || !confirm(`Delete "${b.value.name}"? Its parts go back to stock.`)) return;
  try { await api.deleteBuild(b.value.id); router.replace('/builds'); } catch (e) { error.value = (e as Error).message; }
}

async function startPicking() {
  error.value = '';
  try {
    const all = await api.items();
    stock.value = all.filter((i) => (i.status === 'held' || i.status === 'listed') && i.build_id == null);
    picked.value = [];
    q.value = '';
    picking.value = true;
  } catch (e) { error.value = (e as Error).message; }
}
const shown = computed(() => {
  const t = q.value.trim().toLowerCase();
  return stock.value.filter((i) => !t || `${i.description} ${i.manufacturer} ${i.model} ${types.label(i.kind)}`.toLowerCase().includes(t));
});
async function addPicked() {
  if (!b.value || !picked.value.length) return;
  error.value = '';
  try {
    b.value = await api.updateBuild(b.value.id, { item_ids: picked.value });
    picking.value = false;
  } catch (e) { error.value = (e as Error).message; }
}
async function removePart(i: Item) {
  if (!b.value) return;
  error.value = '';
  try { b.value = await api.updateBuild(b.value.id, { remove_item_ids: [i.id] }); } catch (e) { error.value = (e as Error).message; }
}
function itemDone() { itemEdit.value = null; load(); }

const sellable = computed(() => b.value?.parts.some((p) => p.status !== 'sold' && p.status !== 'discarded') ?? false);
</script>

<template>
  <p><RouterLink to="/builds">← Builds</RouterLink></p>
  <p v-if="error" class="err">{{ error }}</p>
  <template v-if="b">
    <template v-if="editing">
      <BuildForm :build="b" @saved="(x) => { b = x; editing = false; }" @cancel="editing = false" />
    </template>
    <template v-else>
      <h1>{{ b.name }} <span class="pill" :class="b.status">{{ b.status }}</span></h1>
      <div class="grid">
        <div>Parts<br /><strong>{{ b.part_count }}</strong></div>
        <div>Cost of parts<br /><strong>{{ fmt(b.cost_cents) }}</strong></div>
        <div>Target price<br /><strong>{{ fmt(b.target_price_cents) }}</strong></div>
        <div v-if="b.margin_cents !== null && b.margin_cents !== undefined">Margin at target<br />
          <strong :style="{ color: b.margin_cents < 0 ? 'var(--danger)' : 'var(--ok)' }">{{ fmt(b.margin_cents) }}</strong>
        </div>
        <div v-if="b.started_date">Started<br /><strong>{{ b.started_date }}</strong></div>
        <div v-if="b.completed_date">Completed<br /><strong>{{ b.completed_date }}</strong></div>
      </div>
      <p v-if="b.status !== 'complete' && b.missing_kinds.length" class="muted">
        Still needs: {{ b.missing_kinds.map((k) => types.label(k)).join(', ') }}
      </p>
      <p v-if="b.notes" style="white-space: pre-wrap">{{ b.notes }}</p>
      <div class="row">
        <button @click="editing = true">Edit</button>
        <button v-if="sellable" @click="router.push({ name: 'sales', query: { build: String(b.id) } })">Sell build…</button>
        <button class="danger" @click="remove">Delete</button>
      </div>

      <h2>Parts</h2>
      <div v-if="!picking" class="row"><button @click="startPicking">Add parts from stock</button></div>
      <template v-else>
        <input v-model="q" placeholder="Filter stock" style="margin-bottom: .5rem" />
        <table>
          <thead><tr><th></th><th>Type</th><th>Description</th><th class="num">Qty</th><th class="num">Cost basis</th></tr></thead>
          <tbody>
            <tr v-for="i in shown" :key="i.id" class="click" @click="picked.includes(i.id) ? picked.splice(picked.indexOf(i.id), 1) : picked.push(i.id)">
              <td><input type="checkbox" :checked="picked.includes(i.id)" style="width: auto" @click.stop
                @change="picked.includes(i.id) ? picked.splice(picked.indexOf(i.id), 1) : picked.push(i.id)" /></td>
              <td>{{ types.label(i.kind) }}</td>
              <td>{{ i.description }}</td>
              <td class="num">{{ i.quantity }}</td>
              <td class="num">{{ fmt(i.cost_basis_cents) }}</td>
            </tr>
            <tr v-if="!shown.length"><td colspan="5" class="muted">Nothing in stock matches. Split a multi-unit row in Inventory to use just some of its units.</td></tr>
          </tbody>
        </table>
        <div class="row">
          <button class="primary" :disabled="!picked.length" @click="addPicked">Add {{ picked.length || '' }} to build</button>
          <button @click="picking = false">Cancel</button>
        </div>
      </template>

      <table>
        <thead><tr><th>Type</th><th>Description</th><th class="num">Qty</th><th>Status</th><th class="num">Cost basis</th><th></th></tr></thead>
        <tbody>
          <tr v-for="i in b.parts" :key="i.id" class="click" @click="itemEdit = i">
            <td>{{ types.label(i.kind) }}</td>
            <td>{{ i.description }}
              <div v-if="i.manufacturer || i.model || i.serial_number" class="muted">
                {{ [i.manufacturer, i.model].filter(Boolean).join(' ') }}<template v-if="i.serial_number"> · S/N {{ i.serial_number }}</template>
              </div>
            </td>
            <td class="num">{{ i.quantity }}</td>
            <td><span class="pill" :class="i.status">{{ i.status }}</span></td>
            <td class="num">{{ fmt(i.cost_basis_cents) }}</td>
            <td @click.stop><button v-if="i.status !== 'sold'" class="link" @click="removePart(i)">Remove</button></td>
          </tr>
          <tr v-if="!b.parts.length"><td colspan="6" class="muted">No parts yet.</td></tr>
        </tbody>
      </table>
      <ItemDialog v-if="itemEdit" :item="itemEdit" @saved="itemDone" @close="itemEdit = null" />
    </template>
  </template>
</template>
