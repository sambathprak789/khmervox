import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The built app is served by FastAPI on the same origin as the API (spec 2.3, 6.3),
// so no proxy or CORS setup is needed.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
