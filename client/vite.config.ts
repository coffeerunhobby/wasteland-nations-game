import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // allow importing from the monorepo root (e.g. shared sources, assets)
    fs: { allow: ['..'] },
    // dev API → the local @wn/server (pnpm --filter @wn/server dev). When it's not running the
    // client's fetch fails fast and falls back to local generation — same artifact either way.
    proxy: { '/api': 'http://localhost:3000' },
  },
});
