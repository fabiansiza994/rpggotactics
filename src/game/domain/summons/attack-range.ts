import type { GameState } from "../state";
import type { Unit } from "../entities/unit";
import type { SummonDef } from "../content";
import { worldFrozen } from "../cards/world-frozen";

/** Live public owner climate; never persist a bonus that could survive its expiry.
 * The pending release opts in; previously admitted encounters keep their rules. */
export function summonAttackRange(
  state: Pick<GameState, "resonanceRules"> & { units: readonly Unit[] },
  unit: Unit,
  def: Pick<SummonDef, "attackRange">,
): number {
  return state.resonanceRules === 1 &&
    unit.defId === "snow_soldier" &&
    worldFrozen(state.units.find((owner) => owner.id === unit.summon?.ownerId))
    ? 2
    : (def.attackRange ?? 1);
}
