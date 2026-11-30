/** Bump when purposes or optional providers materially change; older choices do not authorize them. */
export const CONSENT_VERSION = 1;
export const CONSENT_KEY = 'rpggo:privacy-consent';
export interface Consent { version: number; decidedAt: string; necessary: true; analytics: boolean }
export function parseConsent(raw: string | null): Consent | null {
  try {
    const v = JSON.parse(raw ?? 'null');
    if (!v || v.version !== CONSENT_VERSION || v.necessary !== true || typeof v.analytics !== 'boolean' || typeof v.decidedAt !== 'string') return null;
    const at = Date.parse(v.decidedAt);
    return Number.isFinite(at) && at <= Date.now() ? { version: CONSENT_VERSION, decidedAt: v.decidedAt, necessary: true, analytics: v.analytics } : null;
  } catch { return null; }
}
function storedConsent() { try { return parseConsent(localStorage.getItem(CONSENT_KEY)); } catch { return null; } }
let current = storedConsent();
const listeners = new Set<() => void>();
/** No providers are installed. Any future optional analytics must register here, never at startup. */
export interface OptionalAnalytics { start(): () => void; clear(): void }
const adapters = new Map<OptionalAnalytics, (() => void) | null>();
function reconcile() {
  for (const [adapter, stop] of adapters) {
    if (current?.analytics && !stop) { try { adapters.set(adapter, adapter.start()); } catch { /* Optional analytics never blocks play. */ } }
    else if (!current?.analytics) {
      adapters.set(adapter, null);
      try { stop?.(); } catch { /* Continue revoking other adapters. */ }
      try { adapter.clear(); } catch { /* Cleanup must target only this adapter's own data. */ }
    }
  }
  for (const listener of listeners) listener();
}
export function registerOptionalAnalytics(adapter: OptionalAnalytics) {
  if (adapters.has(adapter)) throw new Error('Analytics adapter already registered');
  adapters.set(adapter, null); reconcile();
  return () => {
    const stop = adapters.get(adapter); adapters.delete(adapter);
    try { stop?.(); } catch { /* Optional shutdown cannot break the game. */ }
    try { adapter.clear(); } catch { /* Only adapter-owned data may be cleaned. */ }
  };
}
export const consentSnapshot = () => current;
export const subscribeConsent = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function saveConsent(analytics: boolean): boolean {
  current = { version: CONSENT_VERSION, decidedAt: new Date().toISOString(), necessary: true, analytics };
  let persisted = false;
  try { localStorage.setItem(CONSENT_KEY, JSON.stringify(current)); persisted = true; } catch { /* Choice still applies for this page session. */ }
  reconcile(); return persisted;
}
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.key !== CONSENT_KEY && event.key !== null) return;
  current = storedConsent(); reconcile();
});
let gameReady = false;
export const privacyGameReady = () => gameReady;
export function markPrivacyGameReady() { if (!gameReady) { gameReady = true; battleListeners.forEach(fn => fn()); } }
const battles = new Set<symbol>();
const battleListeners = new Set<() => void>();
export const battleSnapshot = () => battles.size > 0;
export const subscribePrivacyBattle = (fn: () => void) => { battleListeners.add(fn); return () => { battleListeners.delete(fn); }; };
export function hideConsentDuringBattle() {
  const id = Symbol('battle'); battles.add(id); battleListeners.forEach(fn => fn());
  return () => { battles.delete(id); battleListeners.forEach(fn => fn()); };
}
export function openConsentPreferences() { window.dispatchEvent(new Event('rpggo:privacy-preferences')); }
