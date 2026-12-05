import type { RuleContext } from "../domain/context";
import type { GameState } from "../domain/state";
import type { GameEvent } from "../domain/events";
import type { Unit } from "../domain/entities/unit";
import type { Pos } from "../domain/core/position";
import { manhattan, samePos, comparePos } from "../domain/core/position";
import {
  canEnter,
  isMovementPrevented,
  effectiveMoveRange,
} from "../domain/board/occupancy";
import { computeReachable } from "../domain/board/pathfinding";
import { hasLineOfSight } from "../domain/board/line-of-sight";
import { allPositions, inBounds } from "../domain/board/board";
import { walkUnit, teleportUnit } from "../domain/combat/movement";
import { dealDamage, defeatUnit } from "../domain/combat/damage";
import {
  updateObjectives,
  finishBattle,
} from "../domain/objectives/objective-rules";
import { endDuelTurn, createDuel, type Loadout } from "../pvp/duel";
import type { GameContent } from "../domain/content";
import {
  bossDefinition,
  legendaryContent,
  LEGENDARY_PROTOCOL,
  type BossId,
  type BossAbility,
} from "./definitions";
export function createLegendaryDuel(
  human: Loadout,
  bossId: BossId,
  level: number,
  seed: number,
  content: GameContent,
): GameState {
  const state = createDuel(
    [human, { heroId: bossId, cards: [] }],
    seed,
    "DUEL",
    "classic",
    legendaryContent(content),
    true,
  );
  const boss = state.units.find((u) => u.id === "champion-b")!,
    d = bossDefinition(bossId, level);
  boss.hp = boss.maxHp = d.hp;
  boss.armor = d.armor;
  state.legendary = {
    version: LEGENDARY_PROTOCOL,
    immediateAttacks: true,
    bossId,
    unitId: boss.id,
    level,
    phase: 1,
    bossTurns: 0,
    actedTurn: -1,
    ready: {},
    shadows: [],
  };
  return state;
}
/** Server-only operation. There is deliberately no client command for selecting an ability. */
export function applyLegendaryTurn(
  state: GameState,
  content: GameContent,
): { state: GameState; events: GameEvent[] } {
  const draft = structuredClone(state),
    events: GameEvent[] = [],
    ctx: RuleContext = {
      state: draft,
      content: legendaryContent(content),
      emit: (e) => events.push(e),
    };
  const l = draft.legendary;
  if (
    !l ||
    l.version !== LEGENDARY_PROTOCOL ||
    draft.outcome ||
    draft.duel?.active !== 1 ||
    draft.pendingCast
  )
    throw Error("NOT_LEGENDARY_TURN");
  if (l.actedTurn === draft.duel.turns) throw Error("LEGENDARY_ALREADY_ACTED");
  l.actedTurn = draft.duel.turns;
  l.bossTurns++;
  const boss = draft.units.find((u) => u.id === l.unitId);
  if (!boss) {
    updateObjectives(ctx);
    return { state: draft, events };
  }
  const d = bossDefinition(l.bossId, l.level),
    targets = () =>
      draft.units.filter((u) => u.faction !== boss.faction && u.hp > 0);
  const cue = (
    ability: BossAbility,
    stage: "ANNOUNCE" | "EXECUTE" | "PHASE",
    tiles: Pos[] = [],
    targetId?: string,
  ) =>
    ctx.emit({
      type: "LEGENDARY_ABILITY",
      unitId: boss.id,
      bossId: l.bossId,
      ability,
      stage,
      tiles: structuredClone(tiles),
      pos: { ...boss.pos },
      ...(targetId ? { targetId } : {}),
    });
  const hit = (unit: Unit, damage: number, ranged = false) => {
    if (draft.outcome || !draft.units.includes(boss)) return;
    dealDamage(
      ctx,
      unit,
      damage,
      boss.id,
      l.bossId === "ogre_king" ? "PHYSICAL" : "ARCANE",
      ranged ? "DIRECT_RANGED" : "DIRECT_MELEE",
    );
    updateObjectives(ctx);
  };
  for (const shadow of [...l.shadows]) {
    const u = draft.units.find((u) => u.id === shadow.unitId);
    if (u && l.bossTurns >= shadow.expiresBossTurn) defeatUnit(ctx, u);
  }
  l.shadows = l.shadows.filter((s) =>
    draft.units.some((u) => u.id === s.unitId),
  );
  const blocked = boss.statuses.some(
    (s) => ctx.content.statuses[s.id]?.preventsActions,
  );
  if (!blocked) {
    if (l.phase === 1 && boss.hp <= boss.maxHp * d.phaseAt) {
      l.phase = 2;
      cue("PHASE", "PHASE");
    }
    const cooldown = (a: BossAbility) => l.bossTurns >= (l.ready[a] ?? 0),
      spent = (a: BossAbility) => {
        l.ready[a] = l.bossTurns + d.cooldown;
      };
    let used = false;
    const executeSpecial = (a: NonNullable<typeof l.announced>) => {
      cue(a.ability, "EXECUTE", a.tiles);
      if (a.ability === "ROYAL_CHARGE") {
        // Fixed announced line, no retargeting. A displacement/stun can defeat the charge.
        if (samePos(boss.pos, a.origin) && !isMovementPrevented(ctx, boss)) {
          const path: Pos[] = [];
          for (const p of a.tiles) {
            if (!canEnter(ctx, p, boss.id)) break;
            path.push(p);
          }
          if (path.length) walkUnit(ctx, boss, path, path.length, "CHARGE");
          for (const u of targets())
            if (
              a.tiles.some((p) => samePos(p, u.pos)) &&
              manhattan(boss.pos, u.pos) <= 1
            )
              hit(u, d.specialDamage);
        }
      } else
        for (const u of targets())
          if (a.tiles.some((p) => samePos(p, u.pos)))
            hit(u, d.specialDamage, true);
    };
    if (l.announced && l.bossTurns >= l.announced.dueBossTurn) {
      const a = l.announced;
      delete l.announced;
      executeSpecial(a);
      used = true;
    }
    const enemies = targets().sort(
      (a, b) =>
        manhattan(a.pos, boss.pos) - manhattan(b.pos, boss.pos) ||
        (a.kind === "HERO" ? -1 : 1) ||
        a.id.localeCompare(b.id),
    );
    const target = enemies[0];
    if (target && !used) {
      if (l.bossId === "ogre_king") {
        const near = enemies.filter((u) => manhattan(u.pos, boss.pos) <= 1);
        if (near.length >= 2 && cooldown("KING_STOMP")) {
          cue(
            "KING_STOMP",
            "EXECUTE",
            allPositions(draft.board).filter(
              (p) => manhattan(p, boss.pos) <= 1,
            ),
          );
          for (const u of near) hit(u, d.damage);
          spent("KING_STOMP");
          used = true;
        }
        if (
          !used &&
          cooldown("ROYAL_CHARGE") &&
          manhattan(target.pos, boss.pos) > 1 &&
          (boss.pos.x === target.pos.x || boss.pos.y === target.pos.y)
        ) {
          const dx = Math.sign(target.pos.x - boss.pos.x),
            dy = Math.sign(target.pos.y - boss.pos.y),
            tiles: Pos[] = [];
          for (let i = 1; i <= 4; i++) {
            const p = { x: boss.pos.x + dx * i, y: boss.pos.y + dy * i };
            if (!inBounds(draft.board, p) || !hasLineOfSight(ctx, boss.pos, p))
              break;
            tiles.push(p);
          }
          if (tiles.length) {
            l.announced = {
              ability: "ROYAL_CHARGE",
              tiles,
              origin: { ...boss.pos },
              dueBossTurn: l.bossTurns + 1,
            };
            if (l.immediateAttacks) {
              const attack = l.announced;
              delete l.announced;
              executeSpecial(attack);
            } else cue("ROYAL_CHARGE", "ANNOUNCE", tiles);
            spent("ROYAL_CHARGE");
            used = true;
          }
        }
        if (!used) {
          moveToward(target, false);
          const t = targets()
            .filter((u) => manhattan(u.pos, boss.pos) <= 1)
            .sort((a, b) => a.hp - b.hp)[0];
          if (t) {
            cue("BRUTAL_AXE", "EXECUTE", [t.pos], t.id);
            hit(t, d.damage);
          }
        }
      } else {
        if (
          manhattan(target.pos, boss.pos) <= 1 &&
          cooldown("SPECTRAL_SHIFT") &&
          !isMovementPrevented(ctx, boss)
        ) {
          const p = allPositions(draft.board)
            .filter(
              (p) =>
                canEnter(ctx, p, boss.id) &&
                manhattan(p, boss.pos) <= 3 &&
                manhattan(p, target.pos) >= 2,
            )
            .sort(
              (a, b) =>
                Math.abs(manhattan(a, target.pos) - 3) -
                  Math.abs(manhattan(b, target.pos) - 3) || comparePos(a, b),
            )[0];
          if (p) {
            cue("SPECTRAL_SHIFT", "EXECUTE", [p]);
            teleportUnit(ctx, boss, p, boss.id);
            spent("SPECTRAL_SHIFT");
            used = true;
          }
        }
        if (
          !used &&
          cooldown("VOID_RIFT") &&
          manhattan(target.pos, boss.pos) <= d.range &&
          hasLineOfSight(ctx, boss.pos, target.pos)
        ) {
          const tiles = allPositions(draft.board).filter(
            (p) => manhattan(p, target.pos) <= (l.phase === 2 ? 1 : 0),
          );
          l.announced = {
            ability: "VOID_RIFT",
            tiles,
            origin: { ...boss.pos },
            dueBossTurn: l.bossTurns + 1,
          };
          if (l.immediateAttacks) {
            const attack = l.announced;
            delete l.announced;
            executeSpecial(attack);
          } else cue("VOID_RIFT", "ANNOUNCE", tiles);
          spent("VOID_RIFT");
          used = true;
        }
        if (
          !used &&
          l.phase === 2 &&
          l.shadows.length < d.maxShadows &&
          cooldown("SUMMON_SHADOWS")
        ) {
          const p = allPositions(draft.board)
            .filter((p) => canEnter(ctx, p) && manhattan(p, boss.pos) <= 2)
            .sort((a,b)=>manhattan(a,target.pos)-manhattan(b,target.pos)||comparePos(a,b))[0];
          if (p) {
            const id = "abyss-shadow-" + draft.nextId++;
            const shadow: Unit = {
              id,
              defId: "abyss_shadow",
              name: "Sombra abisal",
              kind: "ENEMY",
              faction: boss.faction,
              pos: p,
              hp: 3,
              maxHp: 3,
              shield: 0,
              armor: 0,
              moveRange: 2,
              statuses: [],
              targetPreference: "HERO",
            };
            cue("SUMMON_SHADOWS", "EXECUTE", [p]);
            draft.units.push(shadow);
            l.shadows.push({
              unitId: id,
              expiresBossTurn: l.bossTurns + d.shadowLifetime,
              readyBossTurn:l.bossTurns+1,
            });
            ctx.emit({
              type: "UNIT_SPAWNED",
              unitId: id,
              faction: boss.faction,
              kind: "ENEMY",
              pos: p,
            });
            spent("SUMMON_SHADOWS");
            used = true;
          }
        }
        if (!used) {
          moveToward(target, true);
          const t = targets()
            .filter(
              (u) =>
                manhattan(u.pos, boss.pos) <= d.range &&
                hasLineOfSight(ctx, boss.pos, u.pos),
            )
            .sort((a, b) => a.hp - b.hp)[0];
          if (t) {
            cue("ABYSS_SPEAR", "EXECUTE", [t.pos], t.id);
            hit(t, d.damage, true);
          }
        }
      }
    }
  }
  function moveToward(target: Unit, keepDistance: boolean) {
    if (isMovementPrevented(ctx, boss!)) return;
    const budget = effectiveMoveRange(
      ctx,
      boss!,
      d.move + (l!.phase === 2 ? d.phaseMove : 0),
    );
    const nodes = [...computeReachable(ctx, boss!, budget).values()].sort(
      (a, b) =>
        Math.abs(manhattan(a.pos, target.pos) - (keepDistance ? 3 : 1)) -
          Math.abs(manhattan(b.pos, target.pos) - (keepDistance ? 3 : 1)) ||
        a.cost - b.cost ||
        comparePos(a.pos, b.pos),
    );
    const node = nodes[0];
    if (node?.path.length) walkUnit(ctx, boss!, node.path, node.cost);
  }
  if (updateObjectives(ctx)) return { state: draft, events };
  // Shadows are bounded, deterministic PvE units; they do not act on the player's turn.
  for (const s of l.shadows) {
    if(l.bossTurns<s.readyBossTurn)continue;
    const u = draft.units.find((u) => u.id === s.unitId);
    if (
      !u ||
      u.statuses.some((s) => ctx.content.statuses[s.id]?.preventsActions)
    )
      continue;
    const t = targets().sort(
      (a, b) => manhattan(a.pos, u.pos) - manhattan(b.pos, u.pos),
    )[0];
    if (!t) continue;
    if (!isMovementPrevented(ctx, u)) {
      const n = [
        ...computeReachable(ctx, u, effectiveMoveRange(ctx, u)).values(),
      ].sort(
        (a, b) =>
          manhattan(a.pos, t.pos) - manhattan(b.pos, t.pos) || a.cost - b.cost,
      )[0];
      if (n?.path.length) walkUnit(ctx, u, n.path, n.cost);
    }
    if (manhattan(u.pos, t.pos) === 1)
      dealDamage(ctx, t, 1, u.id, "ARCANE", "DIRECT_MELEE");
  }
  if (!updateObjectives(ctx)) {
    if (draft.round >= d.maxRounds) {
      draft.duel!.winner = -1;
      finishBattle(ctx, { result: "DRAW", reason: "ROUND_LIMIT_REACHED" });
    } else endDuelTurn(ctx);
  }
  return { state: draft, events };
}
