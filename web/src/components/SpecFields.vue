<script setup lang="ts">
import type { ItemType } from '../api/client';
import type { SpecForm } from '../specs';

defineProps<{ type: ItemType | undefined }>();
const form = defineModel<SpecForm>({ required: true });
</script>

<template>
  <template v-if="type">
    <label v-for="f in type.fields" :key="f.key">
      {{ f.label }}<template v-if="f.unit"> ({{ f.unit }})</template>
      <select v-if="f.type === 'select'" v-model="form[f.key]">
        <option value="">—</option>
        <option v-for="o in f.options" :key="o" :value="o">{{ o }}</option>
      </select>
      <select v-else-if="f.type === 'boolean'" v-model="form[f.key]">
        <option value="">—</option><option value="yes">Yes</option><option value="no">No</option>
      </select>
      <input v-else-if="f.type === 'number'" v-model="form[f.key]" inputmode="decimal" />
      <input v-else v-model="form[f.key]" />
    </label>
  </template>
</template>
