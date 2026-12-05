import { describe, it, expect } from "vitest";
import { DEFAULT_CONTENT } from "../src/game";
import {
  createLegendaryDuel,
  applyLegendaryTurn,
} from "../src/game/legendary/combat";
import { BOSS_IDS, legendaryContent } from "../src/game/legendary/definitions";
import { applyDuel, duelView } from "../src/game/pvp/duel";
import { drawCards } from "../src/game/domain/cards/deck";
import { validCommand } from "../server/src/pvp";
import type { GameState } from "../src/game";
const content = legendaryContent(DEFAULT_CONTENT);
const human = { heroId: "mage", cards: DEFAULT_CONTENT.heroes.mage!.deck };
function game(id: (typeof BOSS_IDS)[number] = "ogre_king") {
  for (let seed = 1; seed < 100; seed++) {
    const g = createLegendaryDuel(human, id, 0, seed, DEFAULT_CONTENT);
    if (g.duel!.active === 1) {
      delete g.legendary!.immediateAttacks; // Historical admitted encounter coverage.
      g.units.find((u) => u.id === "champion-a")!.pos = { x: 2, y: 2 };
      g.units.find((u) => u.id === "champion-b")!.pos = { x: 5, y: 2 };
      return g;
    }
  }
  throw Error("seed");
}
const pass = (g: GameState) =>
  applyDuel(
    g,
    {
      type: "END_TURN",
      ...(g.player.hand.length > (g.player.handSize ?? g.player.maxHandSize)
        ? { discardUid: g.player.hand[0]!.uid }
        : {}),
    },
    DEFAULT_CONTENT,
  ).state;
describe("authoritative legendary combat", () => {
  for (const id of BOSS_IDS) {
    it(id + " has no cards/energy and keeps the player loadout", () => {
      const g = game(id);
      expect(g.player.hand).toEqual([]);
      expect(g.player.deck).toEqual([]);
      expect(g.player.energy).toBe(0);
      expect(g.duel!.other.hand.length).toBeGreaterThan(0);
      expect(g.units.find((u) => u.id === g.legendary!.unitId)!.defId).toBe(id);
    });
    it(id + " alternates turns and survives empty-deck draws", () => {
      const g = game(id);
      drawCards({ state: g, content, emit: () => {} }, 2);
      expect(g.outcome).toBeNull();
      const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
      expect(a.state.duel!.active).toBe(0);
      expect(() => applyLegendaryTurn(a.state, DEFAULT_CONTENT)).toThrow();
      const b = pass(a.state);
      expect(b.duel!.active).toBe(1);
      expect(b.outcome).toBeNull();
    });
    it(id + " deterministic recovery retains state and announced tiles", () => {
      const g = game(id),
        a = applyLegendaryTurn(g, DEFAULT_CONTENT),
        b = applyLegendaryTurn(JSON.parse(JSON.stringify(g)), DEFAULT_CONTENT);
      expect(a).toEqual(b);
      const view = duelView(a.state, 0, content);
      expect(view.rngState).toBe(0);
      expect(view.duel).toBeUndefined();
      expect(view.player.deck).toEqual([]);
      expect(view.legendary).toEqual(a.state.legendary);
    });
    it(id + " enters phase2 once", () => {
      const g = game(id);
      const u = g.units.find((u) => u.id === g.legendary!.unitId)!;
      u.hp = Math.floor(u.maxHp / 2);
      const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
      expect(a.state.legendary!.phase).toBe(2);
      expect(
        a.events.filter(
          (e) => e.type === "LEGENDARY_ABILITY" && e.stage === "PHASE",
        ),
      ).toHaveLength(1);
    });
  }
  it("cannot request boss actions over client command protocol", () => {
    expect(validCommand({ type: "SERVER_LEGENDARY_TURN" })).toBe(false);
    expect(validCommand({ type: "LEGENDARY_ABILITY", damage: 999 })).toBe(
      false,
    );
  });
  it("announces a fixed charge, gives player a full turn and does not retarget", () => {
    let g = game();
    g.units.find((u) => u.id === g.legendary!.unitId)!.pos = { x: 6, y: 2 };
    g.units.find((u) => u.id === "champion-a")!.pos = { x: 2, y: 2 };
    g = applyLegendaryTurn(g, DEFAULT_CONTENT).state;
    const tiles = structuredClone(g.legendary!.announced!.tiles);
    expect(g.duel!.active).toBe(0);
    g.units.find((u) => u.id === "champion-a")!.pos = { x: 2, y: 3 };
    g = pass(g);
    const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
    expect(
      a.events.some(
        (e) => e.type === "UNIT_DAMAGED" && e.unitId === "champion-a",
      ),
    ).toBe(false);
    expect(
      a.events.find(
        (e) =>
          e.type === "LEGENDARY_ABILITY" &&
          e.ability === "ROYAL_CHARGE" &&
          e.stage === "EXECUTE",
      ),
    ).toMatchObject({ tiles });
  });
  it("rift damages remaining targets after mitigation, moving out avoids it", () => {
    let g = game("abyss_phantom");
    g = applyLegendaryTurn(g, DEFAULT_CONTENT).state;
    const target = g.units.find((u) => u.id === "champion-a")!;
    target.armor = 1;
    target.shield = 1;
    const hp = target.hp;
    g = pass(g);
    const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
    expect(a.state.units.find((u) => u.id === target.id)!.hp).toBe(hp - 3);
  });
  it("stun prevents boss powers without cancelling alternation", () => {
    const g = game();
    g.units.find((u) => u.id === g.legendary!.unitId)!.statuses = [
      { id: "STUNNED", turnsLeft: 2 },
    ];
    const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
    expect(a.events.some((e) => e.type === "LEGENDARY_ABILITY")).toBe(false);
    expect(a.state.duel!.active).toBe(0);
  });
  it("combat has a deterministic upper round bound", () => {
    const g = game();
    g.round = 45;
    const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
    expect(a.state.outcome?.result).toBe("DRAW");
    expect(a.state.duel!.winner).toBe(-1);
  });
});
describe("legendary tactical integrations", () => {
  it("axe hits in place with existing armor and shield rules", () => {
    const g = game();
    g.legendary!.ready.ROYAL_CHARGE = 99;
    g.units.find((u) => u.id === "champion-b")!.pos = { x: 3, y: 2 };
    const p = g.units.find((u) => u.id === "champion-a")!;
    p.armor = 1;
    p.shield = 1;
    const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
    expect(a.state.units.find((u) => u.id === p.id)!.hp).toBe(p.hp - 2);
    expect(
      a.events.some(
        (e) => e.type === "UNIT_MOVED" && e.unitId === "champion-b",
      ),
    ).toBe(false);
  });
  it("charge cannot cross a new blocking obstacle in its announced lane", () => {
    let g = game();
    g = applyLegendaryTurn(g, DEFAULT_CONTENT).state;
    g.obstacles.push({
      id: "wall",
      defId: "pillar",
      pos: { x: 4, y: 2 },
      turnsLeft: null,
    });
    g = pass(g);
    const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
    expect(a.state.units.find((u) => u.id === "champion-b")!.pos).toEqual({
      x: 5,
      y: 2,
    });
    expect(
      a.events.some(
        (e) => e.type === "UNIT_DAMAGED" && e.unitId === "champion-a",
      ),
    ).toBe(false);
  });
  it("rift keeps its public fixed cells after reconnect; walking clear avoids damage", () => {
    let g = game("abyss_phantom");
    g = applyLegendaryTurn(g, DEFAULT_CONTENT).state;
    const warning = structuredClone(g.legendary!.announced);
    g = JSON.parse(JSON.stringify(g));
    expect(g.legendary!.announced).toEqual(warning);
    g.units.find((u) => u.id === "champion-a")!.pos = { x: 2, y: 3 };
    g = pass(g);
    const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
    expect(
      a.events.some(
        (e) => e.type === "UNIT_DAMAGED" && e.unitId === "champion-a",
      ),
    ).toBe(false);
  });
  it("phantom cannot mark a rift outside configured range", () => {
    const g = game("abyss_phantom");
    g.units.find((u) => u.id === "champion-a")!.pos = { x: 0, y: 0 };
    g.units.find((u) => u.id === "champion-b")!.pos = { x: 8, y: 5 };
    const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
    expect(
      a.events.some(
        (e) => e.type === "LEGENDARY_ABILITY" && e.ability === "VOID_RIFT",
      ),
    ).toBe(false);
  });
  it("spectral relocation is limited to a valid unoccupied cell within3 steps", () => {
    const g = game("abyss_phantom");
    g.units.find((u) => u.id === "champion-b")!.pos = { x: 3, y: 2 };
    const a = applyLegendaryTurn(g, DEFAULT_CONTENT);
    const event = a.events.find((e) => e.type === "UNIT_TELEPORTED");
    expect(event).toBeDefined();
    if (event?.type === "UNIT_TELEPORTED") {
      expect(
        Math.abs(event.to.x - event.from.x) +
          Math.abs(event.to.y - event.from.y),
      ).toBeLessThanOrEqual(3);
      expect(
        a.state.units.filter(
          (u) => u.pos.x === event.to.x && u.pos.y === event.to.y,
        ),
      ).toHaveLength(1);
    }
  });
  it("shadows are bounded and expire on the boss turn without creating cards", () => {
    let g = game("abyss_phantom");
    const boss = g.units.find((u) => u.id === "champion-b")!;
    boss.hp = 10;
    g.legendary!.phase = 2;
    g.legendary!.ready.VOID_RIFT = 99;
    g.legendary!.ready.SPECTRAL_SHIFT = 99;
    g = applyLegendaryTurn(g, DEFAULT_CONTENT).state;
    expect(g.legendary!.shadows.length).toBe(1);
    const first = g.legendary!.shadows[0]!.unitId;
    for (let n = 0; n < 4 && !g.outcome; n++) {
      g = pass(g);
      g = applyLegendaryTurn(g, DEFAULT_CONTENT).state;
      expect(g.legendary!.shadows.length).toBeLessThanOrEqual(2);
    }
    expect(g.units.some((u) => u.id === first)).toBe(false);
    const bank = g.duel!.active === 1 ? g.player : g.duel!.other;
    expect([bank.deck, bank.hand, bank.discard]).toEqual([[], [], []]);
  });
});
