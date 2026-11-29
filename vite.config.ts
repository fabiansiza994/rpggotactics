import { requireApprovedPayPalProduction } from './build/paypalProductionGuard.ts';
/// <reference types="vitest/config" />
import { audioDelivery } from './build/audioDelivery.ts';
import { performanceBudget } from './build/performanceBudget.ts';
import { defineConfig, loadEnv } from 'vite';
import { buildIdentity } from './build/buildIdentity.ts';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...Object.fromEntries(Object.entries(process.env).filter(([key, value]) => key.startsWith('VITE_') && value !== undefined)) } as Record<string, string>;
  if (command === 'build' && mode === 'production') requireApprovedPayPalProduction(env);
  return {
  plugins: [react(), performanceBudget(), audioDelivery()],
  // PixiJS alone is ~500 kB minified; the game code is small.
  build: { chunkSizeWarningLimit: 900, assetsDir: `assets/builds/${buildIdentity(process.cwd(), env)}`, rolldownOptions: { output: { assetFileNames: 'assets/shared/[name]-[hash][extname]' } } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Store suites about other features start like an existing player (open roster, no guest
    // cap). The onboarding suites turn it off with vi.stubEnv to exercise the real rules.
    env: { VITE_OPEN_PROGRESSION: '1' },
  },
};
});
