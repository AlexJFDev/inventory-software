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
  return { types, load, byKind, label };
});
