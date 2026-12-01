import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { GameEngine, GameState } from "../../../game";
import { drawRitual, type DrawTicket } from "../../cards/drawRitual";
import { deckFieldPoint } from "../../cards/deckMotionGeometry";
import { EquippedCardBack, STANDARD_CARD_BACK } from "../../cosmetics/CardBack";
import { CardView } from "./CardView";
import "../../../styles/deck-motion.css";
/** Presentation-only: animates already resolved facts; never sends commands or touches RNG. */
export function DeckMotion({
  ticket,
  state,
  engine,
  busy,
}: {
  ticket: DrawTicket;
  state: Readonly<GameState>;
  engine: GameEngine;
  busy: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null),
    own = ticket.ownerId === state.player.heroId;
  const reduced =
    typeof matchMedia !== "undefined" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  const blocked =
    !!state.outcome ||
    !!state.responseWindow ||
    !!(state as GameState & { team?: { chain?: unknown } }).team?.chain;
  useLayoutEffect(() => {
    const measure = () => {
      const root = document.querySelector(".battle");
      const bank =
        [
          ...(root?.querySelectorAll<HTMLElement>("[data-pile-owner]") ?? []),
        ].find((el) => el.dataset.pileOwner === ticket.ownerId) ??
        root?.querySelector(
          own ? ".battle-pile-bank.is-own" : ".battle-pile-bank.is-rival",
        );
      const anchor = (zone: string | undefined) => {
        if (zone === "FIELD" && ticket.target) {
          const p = deckFieldPoint(ticket.target);
          if (p) return p;
        }
        const selector =
          zone === "DISCARD"
            ? ".battle-pile-grave"
            : zone === "HAND"
              ? own
                ? ".hand"
                : ".opponent-hand"
              : ".battle-pile-deck";
        const element =
          zone === "HAND"
            ? root?.querySelector(selector)
            : bank?.querySelector(selector);
        const r = element?.getBoundingClientRect();
        return r && r.width
          ? { x: r.left + r.width / 2, y: r.top + r.height / 2 }
          : {
              x: own ? 70 : innerWidth - 70,
              y:
                zone === "HAND"
                  ? own
                    ? innerHeight - 100
                    : 100
                  : innerHeight - 100,
            };
      };
      const start = {
        ...anchor(ticket.kind === "shuffle" ? "DECK" : ticket.sourceZone),
      };
      if (ticket.kind === "shuffle") {
        start.x = Math.min(innerWidth - 70, Math.max(70, start.x));
        start.y = Math.min(innerHeight - 50, Math.max(74, start.y));
      }
      const end =
        ticket.kind === "shuffle" ? start : anchor(ticket.destination);
      const el = ref.current;
      if (!el) return;
      for (const [k, v] of Object.entries({
        x: start.x,
        y: start.y,
        dx: end.x - start.x,
        dy: end.y - start.y,
      }))
        el.style.setProperty("--deck-" + k, v + "px");
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [ticket, own]);
  useEffect(() => {
    if (blocked || document.hidden) {
      drawRitual.complete();
      return;
    }
    if (busy) return;
    const timer = setTimeout(
      () => drawRitual.finishMotion(ticket.key),
      reduced ? 100 : ticket.kind === "shuffle" ? 1100 : 650,
    );
    const stop = () => drawRitual.complete();
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("blur", stop);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", stop);
      window.removeEventListener("blur", stop);
    };
  }, [ticket, busy, reduced, blocked]);
  const back = () =>
    own ? <EquippedCardBack /> : <img src={STANDARD_CARD_BACK} alt="" />;
  const def = ticket.hidden ? undefined : engine.content.cards[ticket.cardId];
  return createPortal(
    <div
      ref={ref}
      className="deck-motion"
      data-kind={ticket.kind}
      data-reduced={reduced || undefined}
      aria-hidden="true"
    >
      {ticket.kind === "shuffle" ? (
        <div className="deck-shuffle">
          {[-1, 1].map((side) => (
            <div className="deck-packet" key={side} data-side={side}>
              {[0, 1, 2, 3].map((i) => (
                <div className="deck-leaf" key={i}>
                  {back()}
                </div>
              ))}
            </div>
          ))}
          <i className="deck-seal" />
        </div>
      ) : (
        <div className="deck-transfer">
          {def ? (
            <CardView
              def={def}
              hotkey={0}
              selected={false}
              playable
              disabled
              onClick={() => {}}
            />
          ) : (
            back()
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}
