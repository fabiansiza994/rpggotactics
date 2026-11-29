const LIVE_ACTIVATION = 'paypal-live-v1-reviewed';
const PRODUCTION_API = 'https://rpggo-tactics-api.fabiansiza994.workers.dev';
/** Validate an explicit approved build; never synthesize authorization or loosen runtime gates. */
export function requireApprovedPayPalProduction(env: Record<string, string | undefined>) {
  let productionTarget = false;
  try { productionTarget = new URL(env.VITE_TACTICS_API_URL ?? '').origin === PRODUCTION_API; } catch { /* Local-only build. */ }
  if (!productionTarget && env.VITE_PAYPAL_LIVE_ENABLED !== '1') return;
  if (env.VITE_PAYPAL_LIVE_ENABLED !== '1' || env.VITE_PAYPAL_LIVE_ACTIVATION !== LIVE_ACTIVATION || env.VITE_PAYPAL_SANDBOX_ENABLED !== '0') {
    throw new Error('Production PayPal visibility: supply VITE_PAYPAL_LIVE_ENABLED=1, VITE_PAYPAL_LIVE_ACTIVATION=paypal-live-v1-reviewed and VITE_PAYPAL_SANDBOX_ENABLED=0. Build stopped; no security gate was bypassed.');
  }
}
