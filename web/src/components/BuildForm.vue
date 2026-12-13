<script setup lang="ts">
import { reactive, ref } from 'vue';
import { api, type BuildDetail, type BuildInput, type BuildStatus } from '../api/client';
import { toCents, toDollars } from '../money';

const props = defineProps<{ build?: BuildDetail }>();
const emit = defineEmits<{ saved: [b: BuildDetail]; cancel: [] }>();

const STATUSES: BuildStatus[] = ['planning', 'sourcing', 'assembling', 'testing', 'complete'];
const b = props.build;
const f = reactive({
  name: b?.name ?? '',
  status: (b?.status ?? 'planning') as BuildStatus,
  target: toDollars(b?.target_price_cents),
  started: b?.started_date ?? '',
  completed: b?.completed_date ?? '',
  notes: b?.notes ?? '',
});
const error = ref('');
const busy = ref(false);

async function save() {
  error.value = '';
  busy.value = true;
  try {
    const body: BuildInput = {
      name: f.name, status: f.status, target_price_cents: toCents(f.target) ?? null, notes: f.notes,
    };
    // Blank dates are left to the server, which stamps them as the build moves along.
    if (f.started || b?.started_date) body.started_date = f.started || null;
    if (f.completed || b?.completed_date) body.completed_date = f.completed || null;
    emit('saved', b ? await api.updateBuild(b.id, body) : await api.createBuild(body));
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
      <label style="grid-column: span 2">Name<input v-model="f.name" required placeholder="Ryzen 5 gaming PC" /></label>
      <label>Status
        <select v-model="f.status"><option v-for="s in STATUSES" :key="s" :value="s">{{ s }}</option></select>
      </label>
      <label>Target sale price ($)<input v-model="f.target" inputmode="decimal" /></label>
      <label v-if="b">Started<input v-model="f.started" type="date" /></label>
      <label v-if="b">Completed<input v-model="f.completed" type="date" /></label>
      <label style="grid-column: 1 / -1">Notes<textarea v-model="f.notes" /></label>
    </div>
    <p v-if="error" class="err">{{ error }}</p>
    <div class="row">
      <button class="primary" :disabled="busy">{{ b ? 'Save changes' : 'Start build' }}</button>
      <button type="button" @click="emit('cancel')">Cancel</button>
    </div>
  </form>
</template>
