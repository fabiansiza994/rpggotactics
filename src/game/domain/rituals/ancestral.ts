import { turnKey } from "../combat/momentum";
import type { RuleContext } from "../context";
import type { GameState, PlayerState } from "../state";
import type { GameContent } from "../content";
import type { Unit } from "../entities/unit";
import type { CardDefinition, CardInstance } from "../cards/card";
import type { PendingCardChoice } from "../cards/card-choice";
import type { ResolvedTarget } from "../cards/targeting";
import type { RitualInvocation } from "./ancestral-types";
import { allPositions } from "../board/board";
import { isEmptyTile, areHostile, unitById } from "../board/occupancy";
import { hasLineOfSight } from "../board/line-of-sight";
import { manhattan, samePos } from "../core/position";
import { shuffleInPlace } from "../core/rng";
import { ritualMatches } from "./classification";
import {
  spawnSummon,
  summonCapacityOf,
  summonUsage,
  summonLimitFor,
} from "../summons/summons";
import { dealDamage, defeatUnit, healUnit, addShield } from "../combat/damage";
import { loseHpTogether } from "../cards/hp-loss";
import { applyStatus, removeStatus } from "../statuses/status-rules";
import { drawCards } from "../cards/deck";
import { handExcess } from "../cards/hand-limit";
import { bankOfHero, inTurnScope } from "../team/team-state";
import { fail, OK, type RuleResult } from "../result";
export const ancestralEnabled = (s: Pick<GameState, "ancestralRules">) =>
  s.ancestralRules === 2;
export const ritualMonster = (u: Unit) =>
  u.kind === "SUMMON" && !!u.ritualInvocationId && !u.soulVessel;
export const ritualCard = (content: GameContent, id: string) =>
  !!(
    content.cards[id]?.ritualCard ||
    content.cards[id]?.presentation.cardType === "ritual"
  );
export const ritualGraveCount = (s: Readonly<GameState>, c: GameContent) =>
  s.player.discard.filter((x) => ritualCard(c, x.cardId)).length;
const materialChoices = (s: Readonly<GameState>, c: GameContent) =>
  s.player.deck.filter((x) => ritualMatches(c, x.cardId, "COMPONENT"));
export const placementTiles = (ctx: RuleContext, owner: Unit) =>
  allPositions(ctx.state.board).filter(
    (p) =>
      manhattan(p, owner.pos) <= 2 &&
      isEmptyTile(ctx, p) &&
      hasLineOfSight(ctx, owner.pos, p),
  );
export function ancestralUnitEligible(
  ctx: RuleContext,
  caster: Unit,
  u: Unit,
  kind: "RITUAL" | "COPYABLE" | "CONTROLLABLE",
) {
  if (u.hp <= 0 || u.kind !== "SUMMON" || u.soulVessel) return false;
  if (kind === "COPYABLE")
    return (
      !u.spectralShadow &&
      !u.spectralLink &&
      placementTiles(ctx, caster).length > 0
    );
  if (!ritualMonster(u)) return false;
  if (kind === "CONTROLLABLE") {
    if (
      !u.summon ||
      u.temporarySoulControl ||
      u.spectralLink ||
      !areHostile(caster, u)
    )
      return false;
    const def = ctx.content.summons?.[u.defId];
    if (!def) return false;
    const max = summonLimitFor(def, caster),
      owned = ctx.state.units.filter(
        (v) =>
          v.defId === u.defId &&
          (v.summon?.ownerId === caster.id ||
            v.temporarySoulControl?.previousOwnerId === caster.id),
      ).length;
    return (
      summonUsage(ctx.state, caster.id) + u.summon.capacityCost <=
        summonCapacityOf(ctx.content, caster) &&
      (max === undefined || owned < max)
    );
  }
  return true;
}
function availableMaterials(
  s: Readonly<GameState>,
  h: RitualInvocation,
): CardInstance[] {
  const ids = new Set(h.materials.map((c) => c.uid));
  return s.player.discard.filter(
    (c) =>
      ids.has(c.uid) &&
      c.ritualMaterialInvocationId === h.id &&
      !s.player.hand.some((x) => x.uid === c.uid) &&
      !s.player.deck.some((x) => x.uid === c.uid) &&
      !(s.player.altar ?? []).some((x) => x.uid === c.uid),
  );
}
export const returnableInvocations = (s: Readonly<GameState>) =>
  (s.ritualInvocations ?? []).filter(
    (h) => h.ownerId === s.player.heroId && availableMaterials(s, h).length > 0,
  );
export function ancestralAvailable(
  ctx: RuleContext,
  def: CardDefinition,
): boolean {
  const s = ctx.state;
  if (!ancestralEnabled(s)) return false;
  if (s.pileCounts) return s.ancestralLegal?.[def.id] ?? false;
  const owner = unitById(s, s.player.heroId);
  if (!owner) return false;
  if (def.universalRitualMaterial) return false;
  if (def.ancestralAction === "ANUBIS")
    return !s.player.anubisPact && !!materialChoices(s, ctx.content).length;
  if (def.ancestralAction === "RETURN")
    return !!returnableInvocations(s).length;
  if (def.ancestralAction === "CURSE")
    return s.units.some((u) => u.kind === "SUMMON" && !u.soulVessel);
  if (def.targeting.type === "UNIT")
    return s.units.some(
      (u) =>
        ancestralUnitEligible(
          ctx,
          owner,
          u,
          def.targeting.type === "UNIT"
            ? def.targeting.ancestralTarget!
            : "RITUAL",
        ) &&
        (def.targeting.type === "UNIT" && def.targeting.unitFilter === "ENEMY"
          ? areHostile(owner, u)
          : def.targeting.type === "UNIT" && def.targeting.unitFilter === "ALLY"
            ? !areHostile(owner, u)
            : true) &&
        (def.ancestralAction !== "VESSEL" ||
          placementTiles(ctx, owner).length > 0),
    );
  return true;
}
export function recordRitualInvocation(
  ctx: RuleContext,
  ritualId: string,
  materials: readonly Pick<CardInstance, "uid" | "cardId">[],
  unitIds: string[],
  ritualCardId?: string,
): RitualInvocation | undefined {
  if (!ancestralEnabled(ctx.state)) return;
  const h: RitualInvocation = {
    id: `ritual-invocation-${ctx.state.nextId++}`,
    ownerId: ctx.state.player.heroId,
    ritualId,
    ritualCardId,
    materials: materials.map((c) => ({ ...c })),
    unitIds: [...unitIds],
    turn: ctx.state.round,
  };
  (ctx.state.ritualInvocations ??= []).push(h);
  for (const material of materials) {
    const card = ctx.state.player.discard.find((c) => c.uid === material.uid);
    if (card) card.ritualMaterialInvocationId = h.id;
  }
  for (const id of unitIds) {
    const u = unitById(ctx.state, id);
    if (u) u.ritualInvocationId = h.id;
  }
  return h;
}
const opts = (cards: CardInstance[]) =>
  cards
    .slice()
    .sort(
      (a, b) => a.cardId.localeCompare(b.cardId) || a.uid.localeCompare(b.uid),
    )
    .map((card) => ({ uid: card.uid, card: { ...card } }));
const shuffle = (ctx: RuleContext) => {
  shuffleInPlace(ctx.state, ctx.state.player.deck);
  ctx.emit({ type: "DECK_SHUFFLED", ownerId: ctx.state.player.heroId });
};
function pending(
  ctx: RuleContext,
  sourceCardId: string,
  sourceCardUid: string,
  stage: NonNullable<PendingCardChoice["ancestralStage"]>,
  options: PendingCardChoice["options"],
  allowKeep = false,
  targetId?: string,
) {
  ctx.state.player.pendingCardChoice = {
    kind: "ANCESTRAL",
    sourceCardId,
    sourceCardUid,
    ancestralStage: stage,
    options,
    allowKeep,
    targetId,
  };
}
function revealTake(ctx: RuleContext, card: CardInstance) {
  const p = ctx.state.player;
  p.deck = p.deck.filter((c) => c.uid !== card.uid);
  delete card.publicDiscard;
  ctx.emit({
    type: "RITUAL_CARD_REVEALED",
    ownerId: p.heroId,
    cardUid: card.uid,
    cardId: card.cardId,
  });
  const to = ctx.state.deferredHandLimitRules===1||p.hand.length < p.maxHandSize ? "HAND" : "DISCARD";
  ctx.emit({
    type: "CARD_TRANSFERRED",
    ownerId: p.heroId,
    from: "DECK",
    to,
    cardUid: card.uid,
    cardId: card.cardId,
    public: true,
  });
  if (to === "HAND") {
    p.hand.push(card);
    ctx.emit({ type: "CARD_DRAWN", cardUid: card.uid, cardId: card.cardId });
  } else {
    card.publicDiscard = true;
    p.discard.push(card);
    ctx.emit({
      type: "CARD_DISCARDED",
      cardUid: card.uid,
      cardId: card.cardId,
      reason: "HAND_FULL",
    });
  }
  shuffle(ctx);
}
function breakPact(ctx: RuleContext, p: PlayerState) {
  const id = p.anubisPact?.cardUid;
  delete p.anubisPact;
  if (!id) return;
  const i = p.hand.findIndex((c) => c.uid === id);
  if (i >= 0) {
    const card = p.hand.splice(i, 1)[0]!;
    card.publicDiscard = true;
    p.discard.push(card);
    ctx.emit({
      type: "CARD_DISCARDED",
      cardUid: card.uid,
      cardId: card.cardId,
      reason: "EFFECT",
    });
  }
}
function canPay(ctx: RuleContext) {
  const owner = unitById(ctx.state, ctx.state.player.heroId);
  return (
    !!owner &&
    (owner.hp > 1 ||
      ctx.state.player.hand.some((c) => c.cardId === "judgment_blessing"))
  );
}
function offerPact(ctx: RuleContext) {
  const p = ctx.state.player,
    pact = p.anubisPact;
  if (!pact) return;
  if (!materialChoices(ctx.state, ctx.content).length || !canPay(ctx)) {
    breakPact(ctx, p);
    return;
  }
  pact.lastOfferedTurn = p.ancestralOwnTurns ?? 0;
  pending(
    ctx,
    "anubis_pact",
    pact.cardUid,
    "PACT_PAY",
    [{ uid: "PAY", label: "Cumplir el pacto y buscar un material" }],
    true,
  );
}
export function reconcileAncestralPacts(state: GameState) {
  if (!ancestralEnabled(state)) return;
  const banks = [
    state.player,
    state.duel?.other,
    ...(state.duel?.team?.banks ?? []),
  ];
  for (const p of banks)
    if (p)
      for (const c of [
        ...p.hand,
        ...p.deck,
        ...(p.altar ?? []),
        ...(p.banished ?? []),
      ])
        delete c.ritualMaterialInvocationId;
  for (const u of state.units) {
    if (
      u.spectralLink &&
      !state.units.some(
        (v) =>
          v.id === u.spectralLink!.otherId && v.spectralLink?.otherId === u.id,
      )
    )
      delete u.spectralLink;
    if (
      u.soulVessel &&
      u.soulVessel.targetId &&
      !state.units.some(
        (v) =>
          v.id === u.soulVessel!.targetId &&
          ritualMonster(v) &&
          areHostile(u, v),
      )
    )
      u.soulVessel.targetId = "";
  }
  for (const p of banks)
    if (p?.anubisPact && !p.hand.some((c) => c.uid === p.anubisPact!.cardUid)) {
      delete p.anubisPact;
      if (p.pendingCardChoice?.sourceCardId === "anubis_pact")
        delete p.pendingCardChoice;
    }
}
export function beginAncestralAction(
  ctx: RuleContext,
  def: CardDefinition,
  uid: string,
  resolved: ResolvedTarget,
) {
  const p = ctx.state.player,
    owner = unitById(ctx.state, p.heroId)!,
    target = ctx.state.units.find((u) => samePos(u.pos, resolved.impact));
  switch (def.ancestralAction) {
    case "SHADOW":
    case "VESSEL":
      pending(
        ctx,
        def.id,
        uid,
        "PLACE",
        placementTiles(ctx, owner).map((position) => ({
          uid: `tile:${position.x},${position.y}`,
          position,
          label: `Casilla ${position.x + 1},${position.y + 1}`,
        })),
        false,
        target!.id,
      );
      break;
    case "VITALITY":
    case "FURY": {
      const n = ritualGraveCount(ctx.state, ctx.content);
      if (n > 0) {
        const id =
          def.ancestralAction === "FURY"
            ? "ANCESTRAL_FURY"
            : "ANCESTRAL_VITALITY";
        applyStatus(ctx, target!, id, 1, owner.id);
        const s = target!.statuses.find((s) => s.id === id)!;
        s.power = (s.power ?? 0) + n;
        if (id === "ANCESTRAL_VITALITY") {
          const oldMax = target!.maxHp;
          target!.maxHp += n;
          ctx.emit({
            type: "UNIT_MAX_HP_CHANGED",
            unitId: target!.id,
            from: oldMax,
            to: target!.maxHp,
            hpAfter: target!.hp,
          });
          healUnit(ctx, target!, n, owner.id);
        }
      }
      break;
    }
    case "RETURN":
      pending(
        ctx,
        def.id,
        uid,
        "RETURN",
        returnableInvocations(ctx.state).map((h) => ({
          uid: h.id,
          description: h.materials
            .map(
              (c) =>
                `${ctx.content.cards[c.cardId]?.name ?? c.cardId} · ${c.uid} · ${availableMaterials(ctx.state, h).some((x) => x.uid === c.uid) ? "cementerio" : "no recuperable"}`,
            )
            .join(" / "),
          label: `${ctx.content.rituals?.[h.ritualId]?.name ?? ctx.content.cards[h.ritualCardId ?? ""]?.name ?? h.ritualId} · ${h.id} · ${availableMaterials(ctx.state, h).length} materiales`,
          card: h.ritualCardId
            ? { uid: h.id, cardId: h.ritualCardId }
            : undefined,
        })),
      );
      break;
    case "USURP": {
      const u = target!;
      u.temporarySoulControl = {
        previousOwnerId: u.summon!.ownerId,
        controllerId: owner.id,
        turnsLeft: 5,
        appliedOwnTurn: p.ancestralOwnTurns ?? 0,
      };
      u.summon!.ownerId = owner.id;
      u.faction = owner.faction;
      ctx.emit({
        type: "ANCESTRAL_TRIGGER",
        kind: "CONTROL",
        unitId: u.id,
        sourceId: owner.id,
        pos: { ...u.pos },
        amount: 5,
      });
      break;
    }
    case "CURSE":
      for (const u of [...ctx.state.units])
        if (u.kind === "SUMMON" && !u.soulVessel) {
          applyStatus(ctx, u, "POISONED", 1, owner.id);
          const s = u.statuses.find((s) => s.id === "POISONED");
          if (s) s.permanent = true;
        }
      break;
    case "BLESSING":
      for (const u of ctx.state.units.filter((u) => !areHostile(owner, u)))
        for (const s of [...u.statuses])
          if (
            ctx.content.statuses[s.id]?.negative &&
            ctx.content.statuses[s.id]?.cleansable !== false
          )
            removeStatus(ctx, u, s.id, "CLEANSED");
      for (const card of p.hand) delete card.twistedCurse;
      addShield(ctx, owner, 2, owner.id);
      break;
    case "ANUBIS":
      p.anubisPact = {
        cardUid: uid,
        lastOfferedTurn: p.ancestralOwnTurns ?? 0,
      };
      offerPact(ctx);
      break;
  }
}
function finish(ctx: RuleContext, p: PendingCardChoice) {
  delete ctx.state.player.pendingCardChoice;
  if (p.sourceCardUid)
    ctx.emit({
      type: "CARD_RESOLVED",
      cardUid: p.sourceCardUid,
      cardId: p.sourceCardId,
    });
}
function closeReturn(ctx: RuleContext, p: PendingCardChoice) {
  if (handExcess(ctx.state.player) > 0) {
    pending(
      ctx,
      p.sourceCardId,
      p.sourceCardUid!,
      "DISCARD_END",
      opts(ctx.state.player.hand),
    );
    return;
  }
  finish(ctx, p);
  ctx.state.ancestralEndTurn = true;
}
export function resolveAncestralChoice(
  ctx: RuleContext,
  uid: string | null,
): RuleResult {
  const p = ctx.state.player.pendingCardChoice!;
  const choice = p.options.find((o) => o.uid === uid);
  if (uid === null && ctx.state.deferredHandLimitRules === 1 && p.kind === 'ANCESTRAL' && p.ancestralStage === 'DISCARD_END' && p.sourceCardId === 'hand-limit' && p.sourceCardUid === '') {
    delete ctx.state.player.pendingCardChoice;
    return OK;
  }
  if (p.ancestralStage === "PACT_PAY") {
    if (uid === null) {
      breakPact(ctx, ctx.state.player);
      finish(ctx, p);
      return OK;
    }
    if (
      uid !== "PAY" ||
      !choice ||
      !ctx.state.player.anubisPact ||
      !canPay(ctx) ||
      !materialChoices(ctx.state, ctx.content).length
    )
      return fail(
        "INVALID_TARGET",
        "El pacto no tiene pago y material válidos.",
      );
    pending(
      ctx,
      p.sourceCardId,
      p.sourceCardUid!,
      "PACT_TAKE",
      opts(materialChoices(ctx.state, ctx.content)),
    );
    return OK;
  }
  if (!choice)
    return fail(
      "INVALID_TARGET",
      "La selección no corresponde a una opción válida.",
    );
  if (p.ancestralStage === "PACT_TAKE") {
    const pact = ctx.state.player.anubisPact,
      turn = ctx.state.player.ancestralOwnTurns ?? 0,
      card = ctx.state.player.deck.find((c) => c.uid === uid);
    if (
      !pact ||
      pact.cardUid !== p.sourceCardUid ||
      !ctx.state.player.hand.some((c) => c.uid === pact.cardUid) ||
      pact.lastPaidTurn === turn ||
      !card ||
      !ritualMatches(ctx.content, card.cardId, "COMPONENT") ||
      !canPay(ctx)
    )
      return fail("INVALID_TARGET", "Pago o material del pacto no válido.");
    const hero = unitById(ctx.state, ctx.state.player.heroId)!;
    pact.lastPaidTurn = turn;
    if (ctx.state.player.hand.some((c) => c.cardId === "judgment_blessing")) {
      const healed = healUnit(ctx, hero, 1, hero.id);
      if (healed)
        ctx.emit({
          type: "ANCESTRAL_TRIGGER",
          kind: "RESTORE",
          unitId: hero.id,
          sourceId: hero.id,
          pos: { ...hero.pos },
          amount: healed,
        });
    } else {
      hero.hp -= 1;
      ctx.emit({
        type: "ANCESTRAL_TRIGGER",
        kind: "PACT",
        unitId: hero.id,
        sourceId: hero.id,
        pos: { ...hero.pos },
        amount: 1,
      });
      ctx.emit({
        type: "HP_SACRIFICED",
        unitId: hero.id,
        cardId: "anubis_pact",
        amount: 1,
        hpAfter: hero.hp,
      });
    }
    revealTake(ctx, card);
    finish(ctx, p);
    return OK;
  }
  if (p.ancestralStage === "DISCARD_END") {
    const i = ctx.state.player.hand.findIndex((c) => c.uid === uid);
    if (i < 0)
      return fail("INVALID_TARGET", "Elige una carta real de tu mano.");
    const card = ctx.state.player.hand.splice(i, 1)[0]!;
    delete card.publicDiscard;
    ctx.state.player.discard.push(card);
    ctx.emit({
      type: "CARD_DISCARDED",
      cardUid: card.uid,
      cardId: card.cardId,
      reason: "HAND_LIMIT",
    });
    closeReturn(ctx, p);
    return OK;
  }
  if (p.ancestralStage === "RETURN") {
    const h = returnableInvocations(ctx.state).find((h) => h.id === uid);
    if (!h)
      return fail(
        "INVALID_TARGET",
        "Esa invocación no tiene materiales recuperables.",
      );
    for (const c of availableMaterials(ctx.state, h)) {
      ctx.state.player.discard = ctx.state.player.discard.filter(
        (x) => x.uid !== c.uid,
      );
      delete c.publicDiscard;
      ctx.state.player.deck.push(c);
      ctx.emit({
        type: "CARD_TRANSFERRED",
        ownerId: ctx.state.player.heroId,
        from: "DISCARD",
        to: "DECK",
        cardUid: c.uid,
        cardId: c.cardId,
        public: true,
      });
    }
    shuffle(ctx);
    drawCards(ctx, 1);
    closeReturn(ctx, p);
    return OK;
  }
  if (p.ancestralStage === "PLACE") {
    const owner = unitById(ctx.state, ctx.state.player.heroId),
      target = unitById(ctx.state, p.targetId ?? ""),
      pos = choice.position;
    if (
      !owner ||
      !target ||
      !pos ||
      !placementTiles(ctx, owner).some((t) => samePos(t, pos))
    )
      return fail(
        "INVALID_TARGET",
        "La casilla o la invocación ya no son válidas.",
      );
    if (p.sourceCardId === "spectral_shadow") {
      if (!ancestralUnitEligible(ctx, owner, target, "COPYABLE"))
        return fail("INVALID_TARGET", "No puedes copiar esa invocación.");
      const u: Unit = structuredClone(target);
      u.id = `spectral-${ctx.state.nextId++}`;
      u.name = `Sombra de ${target.name}`;
      u.hp = u.maxHp = Math.ceil(target.hp / 2);
      u.statuses = u.statuses.filter((s) => s.id !== "ANCESTRAL_VITALITY");
      u.shield = 0;
      u.faction = owner.faction;
      u.pos = { ...pos };
      u.spectralShadow = true;
      u.spectralLink = { otherId: target.id };
      target.spectralLink = { otherId: u.id };
      delete u.temporarySoulControl;
      delete u.warriorPact;
      u.summon = {
        ownerId: owner.id,
        sourceCardUid: p.sourceCardUid,
        capacityCost: 0,
        lastActedRound: 0,
        readyRound: ctx.state.round + 1,
      };
      ctx.state.units.push(u);
      recordRitualInvocation(ctx, "spectral-rite", [], [u.id], p.sourceCardId);
      ctx.emit({
        type: "UNIT_SPAWNED",
        unitId: u.id,
        faction: u.faction,
        kind: u.kind,
        pos: { ...pos },
      });
      ctx.emit({
        type: "ANCESTRAL_TRIGGER",
        kind: "LINK",
        unitId: u.id,
        sourceId: target.id,
        pos: { ...pos },
        from: { ...target.pos },
        amount: 0,
      });
    } else {
      if (!ritualMonster(target) || !areHostile(owner, target))
        return fail("INVALID_TARGET", "La vasija necesita un ritual enemigo.");
      const u = spawnSummon(ctx, owner, "soul_vessel", pos, p.sourceCardUid);
      if (!u) return fail("INVALID_TARGET", "No se pudo colocar la vasija.");
      u.soulVessel = {
        targetId: target.id,
        energy: 0,
        lastOwnTurn: ctx.state.player.ancestralOwnTurns ?? 0,
      };
    }
    finish(ctx, p);
    return OK;
  }
  return fail("INVALID_TARGET", "Elección ancestral desconocida.");
}
export function ancestralTurnStart(ctx: RuleContext, faction: Unit["faction"]) {
  if (!ancestralEnabled(ctx.state)) return;
  const owners = ctx.state.units.filter(
    (u) =>
      u.kind === "HERO" && u.faction === faction && inTurnScope(ctx.state, u),
  );
  for (const owner of owners) {
    const bank = bankOfHero(ctx.state, owner.id),
      startKey = (ctx.state.duel ? "online:" : "pve:") + turnKey(ctx.state);
    if (bank && bank.ancestralLastStartKey !== startKey) {
      bank.ancestralLastStartKey = startKey;
      bank.ancestralOwnTurns = (bank.ancestralOwnTurns ?? 0) + 1;
    }
    const turn = bank?.ancestralOwnTurns ?? ctx.state.round;
    for (const u of [...ctx.state.units])
      if (u.soulVessel && u.summon?.ownerId === owner.id) {
        const v = u.soulVessel;
        if (v.lastOwnTurn === turn) continue;
        v.lastOwnTurn = turn;
        const target = unitById(ctx.state, v.targetId);
        if (!target || !ritualMonster(target) || !areHostile(owner, target)) {
          v.targetId = "";
          continue;
        }
        const amount = Math.min(1, target.hp);
        v.energy += amount;
        ctx.emit({
          type: "ANCESTRAL_TRIGGER",
          kind: "DRAIN",
          unitId: u.id,
          sourceId: owner.id,
          targetId: target.id,
          pos: { ...u.pos },
          from: { ...target.pos },
          amount,
        });
        loseHpTogether(ctx, [target], amount, u.id);
      }
  }
  reconcileAncestralPacts(ctx.state);
}
export function ancestralTurnEnd(ctx: RuleContext, faction: Unit["faction"]) {
  if (!ancestralEnabled(ctx.state)) return;
  for (const u of ctx.state.units) {
    const c = u.temporarySoulControl;
    if (!c) continue;
    const owner = unitById(ctx.state, c.controllerId);
    if (!owner || owner.faction !== faction || !inTurnScope(ctx.state, owner))
      continue;
    const turn =
      bankOfHero(ctx.state, c.controllerId)?.ancestralOwnTurns ??
      ctx.state.round;
    if (turn <= c.appliedOwnTurn || c.lastCountedOwnTurn === turn) continue;
    c.lastCountedOwnTurn = turn;
    if (--c.turnsLeft > 0) continue;
    const prior = unitById(ctx.state, c.previousOwnerId);
    if (prior) {
      u.summon!.ownerId = prior.id;
      u.faction = prior.faction;
    } else defeatUnit(ctx, u);
    delete u.temporarySoulControl;
    ctx.emit({
      type: "ANCESTRAL_TRIGGER",
      kind: "CONTROL",
      unitId: u.id,
      sourceId: prior?.id ?? u.id,
      pos: { ...u.pos },
      amount: 0,
    });
  }
}
/** Reflected HP loss bypasses ALL damage machinery, including this hook. Never recurse. */
export function reflectSpectralLoss(
  ctx: RuleContext,
  unit: Unit,
  hpLost: number,
) {
  if (!ancestralEnabled(ctx.state) || hpLost <= 0 || !unit.spectralLink) return;
  const other = unitById(ctx.state, unit.spectralLink.otherId);
  if (!other || other.spectralLink?.otherId !== unit.id) return;
  const lost = Math.min(other.hp, hpLost);
  other.hp -= lost;
  ctx.emit({
    type: "UNIT_DAMAGED",
    unitId: other.id,
    sourceId: unit.id,
    damageType: "ARCANE",
    pos: { ...other.pos },
    rawAmount: hpLost,
    armorMitigated: 0,
    shieldAbsorbed: 0,
    hpLost: lost,
    hpAfter: other.hp,
  });
  if (other.hp <= 0) defeatUnit(ctx, other);
}
export function ancestralUnitRemoved(ctx: RuleContext, unit: Unit) {
  if (!ancestralEnabled(ctx.state)) return;
  if (unit.spectralLink) {
    const other = unitById(ctx.state, unit.spectralLink.otherId);
    if (other?.spectralLink?.otherId === unit.id) delete other.spectralLink;
    delete unit.spectralLink;
  }
  const vessel = unit.soulVessel;
  if (vessel && !vessel.exploded && unit.hp <= 0 && !ctx.state.outcome) {
    vessel.exploded = true;
    const amount = Math.min(vessel.energy, 5);
    ctx.emit({
      type: "ANCESTRAL_TRIGGER",
      kind: "EXPLODE",
      unitId: unit.id,
      sourceId: unit.id,
      pos: { ...unit.pos },
      amount,
    });
    if (amount > 0)
      for (const target of [...ctx.state.units].filter(
        (u) => manhattan(u.pos, unit.pos) === 1,
      ))
        dealDamage(ctx, target, amount, unit.id, "ARCANE");
  }
}

export function offerAncestralPactAfterDraw(ctx: RuleContext) {
  if (!ancestralEnabled(ctx.state) || ctx.state.outcome) return;
  reconcileAncestralPacts(ctx.state);
  const p = ctx.state.player;
  if (
    p.anubisPact &&
    !p.pendingCardChoice &&
    p.anubisPact.lastOfferedTurn !== (p.ancestralOwnTurns ?? 0)
  )
    offerPact(ctx);
}

export function beginEndTurnDiscard(ctx:RuleContext){pending(ctx,"hand-limit","","DISCARD_END",opts(ctx.state.player.hand));}
