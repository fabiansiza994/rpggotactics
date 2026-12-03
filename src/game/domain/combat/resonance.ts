import {recordRitualInvocation} from '../rituals/ancestral';
import type { GameState } from "../state";
import type { RuleContext } from "../context";
export const RESONANCE_CARD = "resonance_tower";
export interface ResonanceNetwork {
  ownerId: string;
  towers: { corner: number; pos: { x: number; y: number } }[];
  usedCardUids: string[];
  materials?:{uid:string;cardId:string}[];
  lastBuiltTurn: number;
  active: boolean;
  bonus: number;
}
/** External board coordinates, not tiles, occupancy or units. Serialized for both peers. */
export function resonanceAnchors(width: number, height: number) {
  return [
    { x: -1.15, y: -1.15 },
    { x: width + 0.15, y: -1.15 },
    { x: width + 0.15, y: height + 0.15 },
    { x: -1.15, y: height + 0.15 },
  ];
}
export function resonanceBlock(
  state: Readonly<GameState>,
  uid: string,
  prepaid = false,
): string | null {
  if (state.resonanceRules !== 1)
    return "Esta partida conserva reglas anteriores.";
  const n = state.resonanceNetworks?.[state.player.heroId];
  if (n?.usedCardUids.includes(uid)) return "Esta copia ya construyó su torre.";
  if ((n?.towers.length ?? 0) >= 4) return "Ya construiste las cuatro torres.";
  if (n?.lastBuiltTurn === state.round)
    return "Sólo puedes construir una torre por turno propio.";
  if (!prepaid && state.player.energy <= 0 && state.player.movePoints <= 0)
    return "Necesitas energía o movimiento restante.";
  return null;
}
export function buildResonance(ctx: RuleContext, cardUid: string,cardId=RESONANCE_CARD) {
  if (resonanceBlock(ctx.state, cardUid, true)) return;
  const ownerId = ctx.state.player.heroId;
  const n = ((ctx.state.resonanceNetworks ??= {})[ownerId] ??= {
    ownerId,
    towers: [],
    usedCardUids: [],
    lastBuiltTurn: -1,
    active: false,
    bonus: 0,
  });
  const corner = n.towers.length,
    pos = resonanceAnchors(ctx.state.board.width, ctx.state.board.height)[
      corner
    ]!;
  n.towers.push({ corner, pos });
  n.usedCardUids.push(cardUid);
  if(ctx.state.ancestralRules===2)(n.materials??=[]).push({uid:cardUid,cardId});
  n.lastBuiltTurn = ctx.state.round;
  n.active = n.towers.length === 4;
  n.bonus = n.active ? 2 : 0;
  if(n.active&&n.materials)recordRitualInvocation(ctx,'resonance-network',n.materials,[],'resonance_tower');
  ctx.emit({ type: "RESONANCE_BUILT", ownerId, corner, pos, active: n.active });
}
/** +2 per original recipient per card resolution, after the Power cap, before mitigation. */
export const resonanceBonus = (state: Readonly<GameState>, ownerId: string) =>
  state.resonanceRules === 1 && state.resonanceNetworks?.[ownerId]?.active
    ? 2
    : 0;
