<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, type Build } from '../api/client';
import { fmt } from '../money';
import { useItemTypes } from '../stores/itemTypes';
import BuildForm from '../components/BuildForm.vue';

const router = useRouter();
const types = useItemTypes();
types.load().catch(() => {});
const builds = ref<Build[]>([]);
const error = ref('');
const creating = ref(false);

async function load() {
  error.value = '';
  try { builds.value = await api.builds(); } catch (e) { error.value = (e as Error).message; }
}
onMounted(load);
</script>

<template>
  <h1>Builds</h1>
  <template v-if="creating">
    <BuildForm @saved="(b) => router.push(`/builds/${b.id}`)" @cancel="creating = false" />
  </template>
  <template v-else>
    <div class="row"><button class="primary" @click="creating = true">New build</button></div>
    <p v-if="error" class="err">{{ error }}</p>
    <table>
      <thead>
        <tr><th>Build</th><th>Status</th><th class="num">Parts</th><th>Still needs</th><th class="num">Cost</th><th class="num">Target</th><th class="num">Margin</th></tr>
      </thead>
      <tbody>
        <tr v-for="b in builds" :key="b.id" class="click" @click="router.push(`/builds/${b.id}`)">
          <td>{{ b.name }}<div v-if="b.started_date" class="muted">started {{ b.started_date }}</div></td>
          <td><span class="pill" :class="b.status">{{ b.status }}</span></td>
          <td class="num">{{ b.part_count }}</td>
          <td class="muted">{{ b.status === 'complete' ? '' : b.missing_kinds.map((k) => types.label(k)).join(', ') }}</td>
          <td class="num">{{ fmt(b.cost_cents) }}</td>
          <td class="num">{{ fmt(b.target_price_cents) }}</td>
          <td class="num" :style="{ color: (b.margin_cents ?? 0) < 0 ? 'var(--danger)' : '' }">{{ fmt(b.margin_cents) }}</td>
        </tr>
        <tr v-if="!builds.length"><td colspan="7" class="muted">No builds yet.</td></tr>
      </tbody>
    </table>
  </template>
</template>
