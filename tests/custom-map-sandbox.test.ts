import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankCustomMap, customMapScenario, paintTiles } from '../src/game/maps/custom-map';

/** Same harness as campaign.test.ts: a fresh app store over in-memory localStorage. */
function memoryStorage() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}
async function bootStore() {
  vi.resetModules();
  const { useBattleStore } = await import('../src/presentation/store/battleStore');
  useBattleStore.subscribe((s) => {
    if (s.introLocked) s.introBeat('unlock');
  });
  return useBattleStore;
}

describe('Arcane Map Builder sandbox (MAP_TEST) grants nothing', () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => {
    storage = memoryStorage();
    vi.stubGlobal('window', { localStorage: storage });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a won AI test leaves profile, collection, runs and storage untouched', async () => {
    const store = await bootStore();
    const body = { ...blankCustomMap(), spawns: { A: [{ x: 4, y: 0 }], B: [{ x: 2, y: 6 }, { x: 6, y: 6 }] } };
    const before = { profile: JSON.stringify(store.getState().profile), runs: JSON.stringify(store.getState().runs), worldRuns: JSON.stringify(store.getState().worldRuns), storage: JSON.stringify([...storage.data]) };
    expect(store.getState().startMapTest(customMapScenario(body, 'mage', 'AI'))).toBe(true);
    expect(store.getState()).toMatchObject({ screen: 'BATTLE', mode: 'MAP_TEST', skirmish: null });
    expect(store.getState().state!.scenarioId).toBe('custom_map:courtyard');
    // Decide the battle through the real engine (as campaign.test.ts does): the enemies are gone.
    const state = store.getState().engine!.state as { units: { faction: string }[]; pendingWaves: unknown[] };
    state.units = state.units.filter((u) => u.faction !== 'ENEMY');
    state.pendingWaves = [];
    store.getState().endTurn();
    expect(store.getState().state!.outcome?.result).toBe('WON');
    expect(JSON.stringify(store.getState().profile)).toBe(before.profile);
    expect(JSON.stringify(store.getState().runs)).toBe(before.runs);
    expect(JSON.stringify(store.getState().worldRuns)).toBe(before.worldRuns);
    expect(JSON.stringify([...storage.data])).toBe(before.storage);
    store.getState().backToMenu();
    expect(store.getState()).toMatchObject({ screen: 'MENU', mode: null, engine: null });
  });

  it('explore mode puts the selected champion alone on spawn A1 of the custom board', async () => {
    const store = await bootStore();
    const body = paintTiles(blankCustomMap(12, 10), [{ x: 5, y: 5 }], 'P');
    store.getState().startMapTest(customMapScenario(body, 'mage', 'EXPLORE'));
    const s = store.getState().state!;
    expect(s.board).toMatchObject({ width: 12, height: 10 });
    expect(s.units.filter((u) => u.kind === 'ENEMY')).toHaveLength(0);
    expect(s.units.find((u) => u.kind === 'HERO')!.pos).toEqual(body.spawns.A[0]);
    expect(s.obstacles.map((o) => o.defId)).toEqual(['pillar']);
    expect(s.outcome).toBeNull();
  });
});
