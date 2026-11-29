import { expect, it } from 'vitest';
import { requireApprovedPayPalProduction } from '../build/paypalProductionGuard';
const approved = { VITE_TACTICS_API_URL: 'https://rpggo-tactics-api.fabiansiza994.workers.dev', VITE_PAYPAL_LIVE_ENABLED: '1', VITE_PAYPAL_LIVE_ACTIVATION: 'paypal-live-v1-reviewed', VITE_PAYPAL_SANDBOX_ENABLED: '0' };
it('refuses the previously published combination with a missing activation marker', () => { expect(() => requireApprovedPayPalProduction({ ...approved, VITE_PAYPAL_LIVE_ACTIVATION: undefined })).toThrow('Build stopped'); });
it('does not silently hide approved purchases if both live flags disappear from a production build', () => { expect(() => requireApprovedPayPalProduction({ VITE_TACTICS_API_URL: approved.VITE_TACTICS_API_URL })).toThrow('Build stopped'); });
it('refuses sandbox mixed with an approved live build', () => { expect(() => requireApprovedPayPalProduction({ ...approved, VITE_PAYPAL_SANDBOX_ENABLED: '1' })).toThrow('Build stopped'); });
it('accepts the complete approved combination', () => { expect(() => requireApprovedPayPalProduction(approved)).not.toThrow(); });
it('leaves local-only builds unchanged', () => { expect(() => requireApprovedPayPalProduction({})).not.toThrow(); });
