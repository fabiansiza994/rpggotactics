import {ArcanePowerHud} from '../react/components/ArcanePowerHud';
import {BattleRail} from './BattleRails';
import {OpponentHand} from './OpponentHand';
import { useEffect, useRef, useState } from "react";
import type { GameContent, GameState, CardInstance } from "../../game";
import { EquippedCardBack, STANDARD_CARD_BACK } from "../cosmetics/CardBack";
import { FeatureCard } from "../react/components/BattleCardFeature";
import { GameIcon } from "../react/components/GameIcon";
import {
  CATEGORY_LABEL,
  RARITY_LABEL,
  rangeText,
  targetingNotes,
} from "../react/format";
import {SpellArt} from "../react/components/SpellArt";
import type {PublicDiscardZone} from "../../game/domain/state";
import "../../styles/compact-deck-editor.css";
import "../../styles/battle-piles.css";
export function graveEntries(cards: readonly CardInstance[]) {
  const counts = new Map<string, number>();
  for (const card of cards)
    counts.set(card.cardId, (counts.get(card.cardId) ?? 0) + 1);
  return [...counts].map(([cardId, count]) => ({ cardId, count }));
}
export function BattlePileBank({
  state,
  content,
  opponent = false,
  zone,
}: {
  state: Readonly<GameState>;
  content: GameContent;
  opponent?: boolean;
  zone?:PublicDiscardZone;
}) {
  const [opened, setOpened] = useState<"deck" | "grave" | null>(null),
    [inspect, setInspect] = useState<string | null>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const publicZone=zone??state.publicDiscardZones?.find(z=>opponent?z.heroId!==state.player.heroId:z.heroId===state.player.heroId);
  const cards = publicZone?.cards ?? (opponent ? (state.opponentDiscard ?? []) : state.player.discard);
  const count = publicZone ? cards.length : opponent
    ? (state.pileCounts?.opponentDiscard ?? 0)
    : state.player.discard.length;
  const deck = opponent
    ? (state.pileCounts?.opponentDeck ?? 0)
    : (state.pileCounts?.deck ?? state.player.deck.length);
  const who = publicZone?.label ?? (opponent ? "Rival" : "Tu"),
    card = inspect ? content.cards[cards.find(c=>c.uid===inspect)?.cardId??''] : undefined;
  const blocked=!!state.responseWindow||!!(state as GameState & {team?:{chain?:unknown}}).team?.chain;
  useEffect(() => {
    if (!opened) return;
    if(blocked){dialog.current?.close();return;}
    const previous = document.activeElement as HTMLElement | null;
    const node = dialog.current;
    node?.showModal();
    return () => {
      node?.close();
      if (previous?.isConnected) previous.focus();
    };
  }, [opened,blocked]);
  const currentCard=card;
  if(opponent&&state.legendary)return <aside className="battle-pile-bank is-rival legendary-boss-zones" aria-label="Jefe legendario: sin mazo ni cartas"><strong>{state.units.find(u=>u.id===state.legendary?.unitId)?.name}</strong><span className="legendary-boss-info">Fase {state.legendary.phase}{state.legendary.announced?` · ${state.legendary.announced.ability==='ROYAL_CHARGE'?'Embestida anunciada':'Grieta anunciada'}`:' · Habilidades'}</span></aside>;
  if (opponent && !state.pileCounts && !zone) return <div aria-hidden="true" />;
  return (
    <aside
      className={`battle-pile-bank ${opponent ? "is-rival" : "is-own"}`}
      data-pile-owner={publicZone?.heroId??(opponent?state.units.find(u=>u.kind==='HERO'&&u.id!==state.player.heroId)?.id:state.player.heroId)}
      aria-label={`Zonas de ${who}`}
    >
      <span className="battle-pile-owner"><span>{who}</span><ArcanePowerHud state={state} content={content} heroId={publicZone?.heroId??(opponent?state.units.find(u=>u.kind==='HERO'&&u.id!==state.player.heroId)?.id??'':state.player.heroId)}/>{state.resonanceRules===1&&<span className="resonance-progress" aria-label="Red de Resonancia">{state.resonanceNetworks?.[publicZone?.heroId??(opponent?state.units.find(u=>u.kind==='HERO'&&u.id!==state.player.heroId)?.id??'':state.player.heroId)]?.active?'Red activa +2':`Torres ${state.resonanceNetworks?.[publicZone?.heroId??(opponent?state.units.find(u=>u.kind==='HERO'&&u.id!==state.player.heroId)?.id??'':state.player.heroId)]?.towers.length??0}/4`}</span>}</span>
      {!zone&&<button
        disabled={blocked}
        className="battle-pile battle-pile-deck"
        title={`${who} mazo`}
        aria-label={`${who} mazo: ${deck} cartas`}
        onClick={() => {
          setInspect(null);
          setOpened("deck");
        }}
      >
        <span className="battle-pile-back">
          {opponent ? (
            <img src={STANDARD_CARD_BACK} alt="" />
          ) : (
            <EquippedCardBack />
          )}
        </span>
        <b>{deck}</b>
      </button>}
      <button
        disabled={blocked}
        className="battle-pile battle-pile-grave"
        title={`${who} cementerio`}
        aria-label={`${who} cementerio: ${count} cartas`}
        onClick={() => {
          setInspect(null);
          setOpened("grave");
        }}
      >
        <GameIcon name="discard" />
        <span className="pile-zone-caption">Cementerio</span>
        <b>{count}</b>
      </button>
      {!zone && opponent && state.pileCounts && <BattleRail slot="opponent"><OpponentHand count={state.pileCounts.opponentHand} opponentId={state.units.find(u=>u.kind==='HERO'&&u.id!==state.player.heroId)?.id??''}/></BattleRail> }
      {opened && (
        <dialog
          ref={dialog}
          className="battle-grave-dialog"
          data-pile-owner={publicZone?.heroId??(opponent?state.units.find(u=>u.kind==='HERO'&&u.id!==state.player.heroId)?.id:state.player.heroId)}
      aria-label={`Zonas de ${who}`}
          onCancel={() => setOpened(null)}
          onClose={() => setOpened(null)}
          onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)setOpened(null);}}}
        >
          <header>
            <h2>
              {opened === "deck" ? `${who} mazo` : `${who} cementerio`} ·{" "}
              {opened === "deck" ? deck : count}
            </h2>
            <button aria-label="Cerrar zonas" onClick={() => setOpened(null)}>
              ×
            </button>
          </header>
          {opened === "deck" ? (
            <>
              <p>
                Cartas boca abajo. No se revela el contenido ni el orden de
                robo.
              </p>
              <p>
                {state.competitiveRules || state.duel?.competitiveRules
                  ? "Si debes robar y no quedan cartas, pierdes. Llegar a cero no causa derrota por sí solo."
                  : "Al agotarse el mazo, Historia conserva su reciclaje y Fatiga Arcana actuales."}
              </p>
            </>
          ) : (
            <>
              {opponent && count > cards.length && (
                <p role="status">
                  {count - cards.length} cartas no reveladas. Sus identidades
                  permanecen privadas.
                </p>
              )}
              {currentCard ? (
                <section className="grave-card-detail">
                  <FeatureCard
                    def={currentCard}
                    className="grave-detail-face"
                    extras={{ playable: true }}
                  />
                  <div>
                    <h3>{currentCard.name}</h3>
                    <p>
                      {currentCard.cost} energía ·{" "}
                      {RARITY_LABEL[currentCard.rarity ?? "COMMON"]} ·{" "}
                      {CATEGORY_LABEL[currentCard.category]}
                    </p>
                    <p>{currentCard.rulesText}</p>
                    <p>{rangeText(currentCard)}</p>
                    {targetingNotes(currentCard).map((note) => (
                      <p key={note}>{note}</p>
                    ))}
                    <button onClick={() => setInspect(null)}>
                      Volver al cementerio
                    </button>
                  </div>
                </section>
              ) : cards.length ? (
                <div className="grave-instance-grid" aria-label="Cartas descartadas, más recientes primero">
                 {[...cards].reverse().map((copy,index)=>{const def=content.cards[copy.cardId];return def?<button key={copy.uid} className="grave-instance" onClick={()=>setInspect(copy.uid)} aria-label={`Inspeccionar ${def.name}, copia ${index+1}`}>
                  <SpellArt cardId={def.id} spell={def.presentation.visualKey}/><strong>{def.name}</strong><small>{def.cost} EN · {RARITY_LABEL[def.rarity??'COMMON']}</small>
                 </button>:null;})}
                </div>
              ) : (
                <p>No hay cartas en esta zona.</p>
              )}
            </>
          )}
        </dialog>
      )}
    </aside>
  );
}
