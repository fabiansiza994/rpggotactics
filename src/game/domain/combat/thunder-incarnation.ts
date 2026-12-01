import type { RuleContext } from "../context";
import type { Faction } from "../entities/unit";
import { incarnationActive } from "./incarnation-state";
import { inTurnScope } from "../team/team-state";
import { areHostile } from "../board/occupancy";
import { manhattan } from "../core/position";
import { dealDamage } from "./damage";
/** Called once after owner-start expiry. Fixed passive damage never passes attackDamage. */
export function pulseThunderIncarnation(ctx: RuleContext, faction: Faction) {
  for (const source of [...ctx.state.units]) {
    if (
      source.faction !== faction ||
      !inTurnScope(ctx.state, source) ||
      !incarnationActive(ctx.state, source)
    )
      continue;
    const targets = ctx.state.units.filter(
      (u) =>
        u.hp > 0 && areHostile(source, u) && manhattan(source.pos, u.pos) <= 2,
    );
    if (!targets.length) continue;
    ctx.emit({
      type: "THUNDER_PROXIMITY",
      unitId: source.id,
      from: { ...source.pos },
      targets: targets.map((u) => ({ unitId: u.id, pos: { ...u.pos } })),
    });
    for (const target of targets)
      if (target.hp > 0 && ctx.state.units.includes(target))
        dealDamage(ctx, target, 1, source.id, "ARCANE");
  }
}
