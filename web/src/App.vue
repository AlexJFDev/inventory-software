<script setup lang="ts">
import { useRoute } from 'vue-router';
import { useAuth } from './stores/auth';

const auth = useAuth();
const route = useRoute();
</script>

<template>
  <header v-if="route.name !== 'login'" class="bar">
    <strong>Inventory</strong>
    <nav>
      <RouterLink to="/">Dashboard</RouterLink>
      <RouterLink to="/inventory">Inventory</RouterLink>
      <RouterLink to="/builds">Builds</RouterLink>
      <RouterLink to="/marketplace">Marketplace</RouterLink>
      <RouterLink to="/prices">Prices</RouterLink>
      <RouterLink to="/purchases">Purchases</RouterLink>
      <RouterLink to="/sales">Sales</RouterLink>
    </nav>
    <button class="link" @click="auth.logout()">Log out</button>
  </header>
  <main><RouterView /></main>
</template>
