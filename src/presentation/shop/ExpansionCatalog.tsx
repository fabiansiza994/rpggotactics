import {boxTotal,type BoxSnapshot} from '../../game/store/boxes';
import {freePacksMessage,marketCardIndicators} from './marketCardIndicators';
import {ExpansionProduct} from "./ExpansionProduct";
import {CARD_PRESENTATION_CONTENT as DEFAULT_CONTENT} from '../catalog/cardPresentation';
import { useRef } from "react";
import {
  ownedFor,
  rarityOf,
  type PlayerProfile,
} from "../../game";
import type { MarketExpansionView } from "../../game/store/market-expansions";
import type { CatalogOffer } from "./api";
import { MarketCard } from "./MarketCard";
import { ARCANE_PACK_PRICE, BOOSTER_RARITIES } from "../../game/store/boosters";
import { BoosterOdds } from "./BoosterOdds";

export function ExpansionCatalog({
  expansions,
  offers,
  selectedId,
  onSelect,
  profile,
  onInspect,
  onBuy,
  onReset,
  balance,
  busy,
}: {
  expansions: readonly MarketExpansionView[];
  offers: readonly CatalogOffer[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  profile: PlayerProfile;
  onInspect: (id: string) => void;
  onBuy: (o: CatalogOffer) => void;
  onReset?: (id:string,box:BoxSnapshot)=>Promise<void>;
  balance: number;
  busy: boolean;
}) {
  const oddsDialog = useRef<HTMLDialogElement>(null);
  const resetDialog=useRef<HTMLDialogElement>(null);
  const have = (id: string) => {
    const c = DEFAULT_CONTENT.cards[id];
    return c
      ? ownedFor(
          profile,
          c.heroId ??
            DEFAULT_CONTENT.defaultHeroId ??
            Object.keys(DEFAULT_CONTENT.heroes)[0]!,
          DEFAULT_CONTENT,
        )(id)
      : 0;
  };
  const selected = expansions.find((e) => e.id === selectedId);
  if (!selected)
    return (
      <section className="market-expansions" aria-label="Expansiones">
        <h2>Colecciones de la arena</h2>
        <p>
          Explora las cartas de cada colección. Cada sobre contiene cuatro
          cartas de tu caja, sin reemplazo.
        </p>
        <div
          className="market-expansion-shelf expansion-product-shelf"
          aria-label="Colecciones de cartas"
        >
          {expansions.map(e=><ExpansionProduct key={e.id} expansion={e} offers={offers}
            owned={e.cardIds.filter(id=>have(id)>0).length} onSelect={onSelect}/>)}
        </div>
      </section>
    );
  const cards = selected.cardIds.flatMap((id) =>
    DEFAULT_CONTENT.cards[id] ? [DEFAULT_CONTENT.cards[id]!] : [],
  );
  const ordered = [...cards].sort(
    (a, b) =>
      BOOSTER_RARITIES.indexOf(rarityOf(b)) -
        BOOSTER_RARITIES.indexOf(rarityOf(a)) ||
      a.name.localeCompare(b.name, "es") ||
      a.id.localeCompare(b.id),
  );
  const purchaseOffers = offers
    .filter((o) => o.booster?.expansionId === selected.id)
    .sort((a, b) => (a.booster?.packs ?? 1) - (b.booster?.packs ?? 1));
  const chosen =
    purchaseOffers.find((o) => !o.booster?.freeGrant) ?? purchaseOffers[0];
  const box=chosen?.booster?.box;
  const remaining=box?boxTotal(box.remaining):0;
  const freeOffer = purchaseOffers.find((o) => o.booster?.freeGrant);
  const freeRemaining = freeOffer?.freeRemaining ?? 0;
  const detailCard = (id: string, caption?: string) => {
    const c = DEFAULT_CONTENT.cards[id];
    const counts = c ? marketCardIndicators(c, have(id), box) : null;
    return c && counts ? (
      <article className="market-card-item" key={id} data-owned={have(id) > 0}>
        {caption && <em>{caption}</em>}
        <button
          className="market-card-button"
          onClick={() => onInspect(id)}
          aria-label={`Consultar ${c.name}; ${counts.owned} copias poseídas; ${counts.remaining === null ? "fuera del inventario de esta caja" : `${counts.remaining} disponibles en esta caja`}; límite por mazo ${counts.deckLimit}`}
        >
          <MarketCard card={c} />
          {!offers.some(o=>o.booster?.expansionId===selected.id && o.contents.some(x=>x.kind==='CARD'&&x.cardId===id)) && <small className="market-card-source">{c.acquisition?.source ? 'Fuente exclusiva · fuera del sobre' : 'Fuera del sobre disponible'}</small>}
          <span className="market-deck-limit" title={`Máximo ${counts.deckLimit} por mazo`}
            aria-label={`Límite por mazo: ${counts.deckLimit}`}>{counts.deckLimit}</span>
          {counts.remaining===null&&!box&&<span className="market-copy-indicator" title={`${counts.owned} copias poseídas`} aria-label={`${counts.owned} copias poseídas`}>{counts.owned}</span>}
          {counts.remaining !== null && <span className="market-copy-indicator"
            title={`${counts.owned} copias poseídas · ${counts.remaining} disponibles en esta caja`}
            aria-label={`${counts.owned} copias poseídas; ${counts.remaining} disponibles en esta caja`}>
            {counts.owned}/{counts.remaining}
          </span>}
        </button>
      </article>
    ) : null;
  };
  return (
    <article
      className="market-expansion-page"
      aria-label={`Detalles de ${selected.name}`}
    >
      <button onClick={() => onSelect(null)}>← Expansiones</button>
      <header className="market-expansion-compact">
        <h2>{selected.name}</h2>
        <p>
          Saldo: <strong>{balance.toLocaleString("es-CO")} Cristales</strong>
        </p>
        {box&&<section className="market-box-status" aria-label="Inventario de caja">
          <strong>Caja {box.generation} · {remaining} cartas restantes</strong>
          <p>{remaining/4} sobres restantes · {Object.entries(box.remaining).filter(([id])=>DEFAULT_CONTENT.cards[id]?.rarity==='ULTRA').reduce((n,[,v])=>n+v,0)} Ultras restantes</p>
          <progress aria-label="Progreso de la caja" max={boxTotal(box.initial)} value={boxTotal(box.initial)-remaining}/>
          <button disabled={busy||!onReset} onClick={()=>resetDialog.current?.showModal()}>Reiniciar caja</button>
        </section>}
        {selected.status === "AVAILABLE" && selected.packs.length>0 && (
          <div className="market-hero-purchase">
            {freeOffer && freeRemaining > 0 && (
              <div className="market-free-packs">
                <strong>
                  🎁 {freePacksMessage(freeRemaining)}
                </strong>
                <p role="status">Sobres gratuitos restantes: {freeRemaining}/{freeOffer.purchaseLimit ?? selected.freePacksPerPlayer}</p>
              </div>
            )}
            {freeOffer && freeRemaining > 0 ? (
              <div className="market-free-packs">
                <button
                  className="shop-primary"
                  disabled={busy || !freeOffer.availability.purchasable}
                  onClick={() => onBuy(freeOffer)}
                >
                  ABRIR SOBRE GRATIS
                </button>
                <small>
                  Después: {chosen?.price ?? ARCANE_PACK_PRICE} Cristales por sobre. Mismo
                  contenido y probabilidades.
                </small>
              </div>
            ) : (
              <div className="market-buy-options">
                {purchaseOffers
                  .filter((o) => !o.booster?.freeGrant)
                  .map((o) => (
                    <div key={o.id}>
                      <button
                        className="shop-primary"
                        disabled={
                          busy ||
                          !o.availability.purchasable ||
                          balance < o.price
                        }
                        aria-label={`Comprar x${o.booster?.packs ?? 1} · ${o.price.toLocaleString("es-CO")} Cristales${balance < o.price ? "; saldo insuficiente" : ""}`}
                        title={balance < o.price ? "Saldo insuficiente" : undefined}
                        onClick={() => onBuy(o)}
                      >
                        Comprar x{o.booster?.packs ?? 1} ·{" "}
                        {o.price.toLocaleString("es-CO")} Cristales
                      </button>
                    </div>
                  ))}
              </div>
            )}
            <div className="market-hero-secondary">
              <button onClick={() => oddsDialog.current?.showModal()}>
                Probabilidades
              </button>
            </div>
          </div>
        )}
      </header>
      <dialog ref={resetDialog} className="shop-dialog" aria-labelledby="reset-box-title">
        <h3 id="reset-box-title">¿Reiniciar esta caja?</h3>
        <p>Todas las cartas volverán a estar disponibles. Conservarás las cartas que ya conseguiste. Esta acción no devuelve Cristales.</p>
        <p>No reinicia tus sobres gratuitos ni modifica tus mazos. No entrega cartas automáticamente.</p>
        <button disabled={busy} onClick={()=>resetDialog.current?.close()}>Cancelar</button>
        <button disabled={busy||!box||!onReset} onClick={()=>{if(box&&onReset){resetDialog.current?.close();void onReset(selected.id,box);}}}>Confirmar reinicio gratuito</button>
      </dialog>
      <dialog
        ref={oddsDialog}
        className="shop-dialog market-odds-dialog"
        aria-label="Probabilidades del sobre"
      >
        <button
          className="shop-close"
          aria-label="Cerrar probabilidades"
          onClick={() => oddsDialog.current?.close()}
        >
          ×
        </button>
        {chosen ? (
          <BoosterOdds offer={chosen} />
        ) : (
          <p>No hay sobres disponibles.</p>
        )}
      </dialog>
      {selected.status === "COMING_SOON" ? (
        <p className="shop-message">
          Próximamente. Catálogo pendiente de publicación; compras
          deshabilitadas.
        </p>
      ) : (
        <>
          <section className="market-catalog" aria-label="Catálogo completo">
            <h3>Cartas de la expansión · {cards.length} cartas</h3>
            <div className="market-expansion-cards">
              {ordered.map((c) => detailCard(c.id))}
            </div>
          </section>
        </>
      )}
    </article>
  );
}
