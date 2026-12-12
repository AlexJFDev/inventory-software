<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { apiUrl } from '../api/client';
import { useAuth } from '../stores/auth';

const auth = useAuth();
const router = useRouter();
const token = ref('');
const url = ref(apiUrl());
const error = ref('');
const busy = ref(false);

async function submit() {
  error.value = '';
  busy.value = true;
  try {
    await auth.login(token.value, url.value);
    router.replace({ name: 'inventory' });
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="login" @submit.prevent="submit">
    <h1>Inventory</h1>
    <label>Security token<input v-model="token" type="password" autocomplete="current-password" required autofocus /></label>
    <details>
      <summary class="muted">API address</summary>
      <label>API URL<input v-model="url" type="url" /></label>
    </details>
    <p v-if="error" class="err">{{ error }}</p>
    <button class="primary" :disabled="busy || !token">Log in</button>
  </form>
</template>
