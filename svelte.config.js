import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter(),
    // Both build passes must use the same ID for client hydration.
    version: { name: process.env.BUILD_ID ?? 'dev' }
  }
};

export default config;
