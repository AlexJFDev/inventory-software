import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api, type ItemType } from '../api/client';

/** The type catalog comes from the API (GET /item-types); the web app hard-codes none of it. */
export const useItemTypes = defineStore('itemTypes', () => {
  const types = ref<ItemType[]>([]);
  let loading: Promise<void> | null = null;

  function load(): Promise<void> {
    loading ??= api.itemTypes().then((t) => { types.value = t; }).catch((e) => { loading = null; throw e; });
    return loading;
  }
  const byKind = computed(() => new Map(types.value.map((t) => [t.kind, t])));
  const label = (kind: string) => byKind.value.get(kind as ItemType['kind'])?.label ?? kind;
  /** "Capacity per module: 16 GB · Type: DDR4" style summary of an item's specs, using the type's field labels. */
  function describeSpecs(kind: string, specs: Record<string, string | number | boolean> | undefined): string {
    const def = byKind.value.get(kind as ItemType['kind']);
    if (!def || !specs) return '';
    return def.fields
      .filter((f) => specs[f.key] !== undefined)
      .map((f) => {
        const v = specs[f.key];
        const shown = typeof v === 'boolean' ? (v ? 'yes' : 'no') : `${v}${f.unit ? ` ${f.unit}` : ''}`;
        return `${f.label}: ${shown}`;
      })
      .join(' · ');
  }
  return { types, load, byKind, label, describeSpecs };
});
