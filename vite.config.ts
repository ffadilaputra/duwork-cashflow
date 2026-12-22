import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Lists every built file, so the service worker can store them all. */
function precacheList(): Plugin {
  return {
    name: 'precache-list',
    apply: 'build',
    generateBundle: {
      // Last, so files other plugins add (the SQLite worker) are included.
      order: 'post',
      handler(_options, bundle) {
        const files = Object.keys(bundle).filter((file) => !file.endsWith('.map'));
        this.emitFile({
          type: 'asset',
          fileName: 'precache.json',
          source: JSON.stringify(files.map((file) => `/${file}`))
        });
      }
    }
  };
}

export default defineConfig({
  plugins: [react(), precacheList()],
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  // The SQLite package loads its own files by URL, which pre-bundling and
  // non-module workers both break.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  build: {
    rollupOptions: {
      output: {
        // Keep React itself in a separate chunk from app code, so a browser
        // that already cached the vendor chunk doesn't need to re-download
        // it every time app code changes.
        manualChunks: {
          vendor: ['react', 'react-dom']
        }
      }
    }
  }
});
