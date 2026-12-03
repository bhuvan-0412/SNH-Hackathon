import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Fonts go inside the CSS, so the offline copy of the app (which keeps the page and its files) has them too.
  build: { assetsInlineLimit: (file) => (file.endsWith('.woff2') ? true : undefined) },
  test: { include: ['test/**/*.test.ts'] },
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:8787',
      '/sync': { target: 'ws://localhost:8787', ws: true },
    },
  },
});
