<script setup lang="ts">
import { computed, watch } from 'vue';
import type { ItemForm } from '../itemForm';
import { useItemTypes } from '../stores/itemTypes';
import { toForm } from '../specs';
import SpecFields from './SpecFields.vue';

/**
 * Every editable field of an item, laid out as a form grid. Shared by the item dialog and the
 * new-purchase form so both capture the same details. Callers add their own extras (status, basis)
 * through the default slot.
 */
const form = defineModel<ItemForm>({ required: true });
defineProps<{ lockQuantity?: boolean; hideInstance?: boolean }>();

const types = useItemTypes();
const typeDef = computed(() => types.byKind.get(form.value.kind));
const serialLocked = computed(() => Number(form.value.quantity) > 1);

// Switching type swaps in that type's fields; going back restores what was typed for it.
const stash = new Map<string, ItemForm['specs']>();
watch(() => form.value.kind, (next, prev) => {
  stash.set(prev, form.value.specs);
  form.value.specs = stash.get(next) ?? toForm(types.byKind.get(next), undefined);
});
</script>

<template>
  <div class="grid">
    <label>Type
      <select v-model="form.kind">
        <option v-for="t in types.types" :key="t.kind" :value="t.kind">{{ t.label }}</option>
      </select>
    </label>
    <label>Manufacturer<input v-model="form.manufacturer" placeholder="ASUS, Crucial, Intel…" /></label>
    <label>Model / part number<input v-model="form.model" /></label>
    <label style="grid-column: 1 / -1">Description
      <input v-model="form.description" placeholder="Leave blank to use manufacturer + model" />
    </label>
    <SpecFields v-model="form.specs" :type="typeDef" />
    <label v-if="!hideInstance">Serial number
      <input v-model="form.serial" :disabled="serialLocked" :placeholder="serialLocked ? 'one unit only' : ''" />
    </label>
    <label>Condition<input v-model="form.condition" /></label>
    <label>Quantity<input v-model="form.quantity" type="number" min="1" :disabled="lockQuantity" /></label>
    <label v-if="!hideInstance">Location<input v-model="form.location" /></label>
    <label>Estimate per unit ($)<input v-model="form.est" inputmode="decimal"
      :placeholder="hideInstance ? 'what it is worth' : 'splits the purchase price'" /></label>
    <slot />
    <label style="grid-column: 1 / -1">Notes (anything else)<textarea v-model="form.details" /></label>
  </div>
</template>
