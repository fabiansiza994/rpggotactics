import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
let data: Map<string, string>;
let win: EventTarget;
beforeEach(() => {
  vi.resetModules(); data = new Map(); win = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } });
});
afterEach(() => vi.unstubAllGlobals());
describe('privacy consent boundaries', () => {
  it('first visit denies optional analytics and stores no implicit decision', async () => {
    const c = await import('../src/presentation/privacy/consent');
    expect(c.consentSnapshot()).toBeNull();
    const start = vi.fn(() => vi.fn()), clear = vi.fn(); c.registerOptionalAnalytics({ start, clear });
    expect(start).not.toHaveBeenCalled(); expect(data.size).toBe(0);
  });
  it('reject persists version, timestamp and categories; reloading remembers it without touching game data', async () => {
    data.set('rpggo:session', 'essential'); data.set('audio', 'muted');
    const c = await import('../src/presentation/privacy/consent'); expect(c.saveConsent(false)).toBe(true);
    expect(c.consentSnapshot()).toMatchObject({ necessary: true, analytics: false, version: c.CONSENT_VERSION });
    expect(Number.isFinite(Date.parse(c.consentSnapshot()!.decidedAt))).toBe(true);
    vi.resetModules(); const reload = await import('../src/presentation/privacy/consent');
    expect(reload.consentSnapshot()?.analytics).toBe(false); expect(data.get('rpggo:session')).toBe('essential'); expect(data.get('audio')).toBe('muted');
  });
  it('accept starts only registered analytics; withdrawal stops and cleans only those adapters', async () => {
    const c = await import('../src/presentation/privacy/consent');
    const stop = vi.fn(), clear = vi.fn(), start = vi.fn(() => stop); c.registerOptionalAnalytics({ start, clear });
    c.saveConsent(true); c.saveConsent(true); expect(start).toHaveBeenCalledTimes(1);
    clear.mockClear(); c.saveConsent(false); expect(stop).toHaveBeenCalledTimes(1); expect(clear).toHaveBeenCalledTimes(1);
    expect(c.consentSnapshot()?.analytics).toBe(false); c.saveConsent(true); expect(start).toHaveBeenCalledTimes(2);
  });
  it('malformed, outdated purposes, missing fields and future decisions require a fresh choice', async () => {
    const c = await import('../src/presentation/privacy/consent');
    for (const value of ['bad', '{}', JSON.stringify({ version: 0, necessary: true, analytics: true, decidedAt: new Date().toISOString() }), JSON.stringify({ version: c.CONSENT_VERSION, necessary: true, analytics: true, decidedAt: '2999-01-01' })]) expect(c.parseConsent(value)).toBeNull();
  });
  it('an existing grant is revoked across tabs without clearing essential storage', async () => {
    const c = await import('../src/presentation/privacy/consent'); c.saveConsent(true);
    const stop = vi.fn(); c.registerOptionalAnalytics({ start: () => stop, clear: vi.fn() });
    data.set(c.CONSENT_KEY, JSON.stringify({ ...c.consentSnapshot(), analytics: false }));
    const event = new Event('storage'); Object.defineProperty(event, 'key', { value: c.CONSENT_KEY }); win.dispatchEvent(event);
    expect(c.consentSnapshot()?.analytics).toBe(false); expect(stop).toHaveBeenCalledTimes(1);
  });
  it('blocked storage retains a session decision and never blocks play', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } });
    const c = await import('../src/presentation/privacy/consent'); expect(c.saveConsent(false)).toBe(false); expect(c.consentSnapshot()?.analytics).toBe(false);
  });
  it('overlapping combat surfaces stay suppressed until every battle unmounts', async () => {
    const c = await import('../src/presentation/privacy/consent'); expect(c.privacyGameReady()).toBe(false); c.markPrivacyGameReady();
    const app = c.hideConsentDuringBattle(), frame = c.hideConsentDuringBattle(); expect(c.battleSnapshot()).toBe(true);
    app(); expect(c.battleSnapshot()).toBe(true); frame(); expect(c.battleSnapshot()).toBe(false);
  });
});
