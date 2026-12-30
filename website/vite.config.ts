import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter({ pages: 'dist' }),
      files: { assets: 'public' },
      version: { pollInterval: 0 }
    })
  ],
  server: { fs: { allow: ['.', '../src/lib', '../node_modules'] } }
});
