import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  define: { __FORGE_BUILD__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA ?? null) },
  build: {
    rollupOptions: {
      input: {
        combat: fileURLToPath(new URL('index.html', import.meta.url)),
        roster: fileURLToPath(new URL('roster.html', import.meta.url)),
      },
      output: {
        manualChunks(id) {
          if (id.includes('/three/build/three.module.js')) return 'webgl';
          if (id.includes('/three/build/three.core.js')) return 'three';
        },
        onlyExplicitManualChunks: true,
      },
    },
  },
});
