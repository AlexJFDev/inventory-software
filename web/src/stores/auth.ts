import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api, saveApiUrl, saveToken, setUnauthorizedHandler, storedToken } from '../api/client';
import { router } from '../router';

export const useAuth = defineStore('auth', () => {
  const token = ref(storedToken());

  function logout() {
    token.value = '';
    saveToken('');
    if (router.currentRoute.value.name !== 'login') router.push({ name: 'login' });
  }

  /** Verifies the token against the API before persisting it. Throws on failure. */
  async function login(candidate: string, url?: string) {
    const prevToken = storedToken();
    saveToken(candidate.trim());
    if (url !== undefined) saveApiUrl(url);
    try {
      await api.summary();
    } catch (e) {
      saveToken(prevToken);
      throw e;
    }
    token.value = candidate.trim();
  }

  setUnauthorizedHandler(logout);
  return { token, login, logout };
});
