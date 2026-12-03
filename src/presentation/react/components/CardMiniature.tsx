import type { CardDefinition } from "../../../game";
import { FeatureCard } from "./BattleCardFeature";
import "../../../styles/card-miniature.css";
/** Scale the complete existing face as one object, never reflow text inside a tiny flight. */
export function CardMiniature({
  def,
  width = 150,
}: {
  def: CardDefinition;
  width?: number;
}) {
  return (
    <span
      className="card-miniature"
      aria-hidden="true"
      style={{ width, height: width * 1.4 }}
    >
      <span
        className="card-miniature-scale"
        style={{ transform: `scale(${width / 350})` }}
      >
        <FeatureCard
          def={def}
          extras={{ playable: true }}
          ariaHidden
          interactive={false}
          className="card-miniature-face"
        />
      </span>
    </span>
  );
}
