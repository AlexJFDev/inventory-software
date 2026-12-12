import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Relative base + hash routing: works under any GitHub Pages path with no SPA fallback.
export default defineConfig({ base: './', plugins: [vue()] });
