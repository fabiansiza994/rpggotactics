import {
  BOSS_DEFINITIONS,
  type BossId,
} from "../../game/legendary/definitions";
import "../../styles/legendary-ranked.css";
export function LegendaryPortrait({ id }: { id: BossId }) {
  return (
    <div
      role="img"
      aria-label={BOSS_DEFINITIONS[id].name}
      className={`legendary-portrait legendary-${id}`}
      style={{
        backgroundImage: "url(/art/legendary-ranked/portraits.png)",
        backgroundPosition: id === "ogre_king" ? "left center" : "right center",
      }}
    />
  );
}
