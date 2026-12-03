import type { CardInstance } from "../cards/card";
export type AncestralAction =
  | "SHADOW"
  | "VITALITY"
  | "FURY"
  | "RETURN"
  | "USURP"
  | "CURSE"
  | "VESSEL"
  | "ANUBIS"
  | "BLESSING";
export interface RitualInvocation {
  id: string;
  ownerId: string;
  ritualId: string;
  ritualCardId?: string;
  materials: Pick<CardInstance, "uid" | "cardId">[];
  unitIds: string[];
  turn: number;
}
export interface TemporarySoulControl {
  previousOwnerId: string;
  controllerId: string;
  turnsLeft: number;
  appliedOwnTurn: number;
  lastCountedOwnTurn?: number;
}
