import '../../../styles/world-frozen.css';
import '../../../styles/combat-clarity.css';
import { CardTypeVisual } from './CardTypeVisual';
import { CardOriginBadge } from './CardOriginBadge';
import { useCardPremiumEffect } from '../../cards/useCardPremiumEffect';
import { CardPremiumFx } from './CardPremiumFx';
import { worldRewardIdentity } from '../../cards/worldRewardPresentation';
import { RitualGlyph } from './RitualGlyph';
import type { CardDefinition } from '../../../game';
import { CATEGORY_LABEL, rangeText } from '../format';
import { CardPattern } from './CardPattern';
import { SpellArt } from './SpellArt';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import './CardHoldProgress.css';
import { CARD_HOLD_MS, cardHold, mobileCombat } from '../mobileCombat';
import { CARD_IDENTITY } from '../../assets/visualIdentity';
import { GameIcon } from './GameIcon';
import type { IconName } from '../../assets/iconPaths';
import { STAGGER, staggerDelay } from '../../motion/tokens';
import type { CardBlock } from '../cardBlock';

interface Props {
  responseRole?: string;
  responseProgress?: number;
  presentationHidden?: boolean;
  suppressTooltip?: boolean;
  def: CardDefinition;
  hotkey: number;
  selected: boolean;
  playable: boolean;
  disabled?: boolean;
  /** Why it cannot be played now (cardBlock.ts); shown as a chip, detail on hover/focus/tap. */
  block?: CardBlock;
  /** Fine-pointer hover / keyboard focus in or out, for the hand's explanation hint. */
  onInspect?(on: boolean): void;
  onClick(): void;
  onLongInspect?(): void;
  inspected?: boolean;
  onCancel?(): void;
  handSize?: number;
  uid?: string;
  effectiveCost?: number;
}

function compactText(text: string, maxLength = 52): string {
  if (text.length <= maxLength) return text;
  const excerpt = text.slice(0, maxLength + 1);
  const boundary = excerpt.lastIndexOf(' ');
  return `${excerpt.slice(0, boundary > 24 ? boundary : maxLength).trimEnd()}…`;
}

export const CATEGORY_ICON: Record<CardDefinition['category'], IconName> = {
  ATTACK: 'melee',
  MOVEMENT: 'move',
  DEFENSE: 'shield',
  CONTROL: 'target',
  TERRAIN: 'tile',
  UTILITY: 'arcane',
};

/** Illustrated presentation; all rule text and costs come directly from Core content. */
export function CardView({
  presentationHidden = false,
  suppressTooltip = false,
  def,
  hotkey,
  selected,
  playable,
  disabled,
  block,
  responseRole,
  responseProgress,
  onInspect,
  onClick,
  inspected=false,
  onCancel,
  onLongInspect,
  handSize = 5,
  uid,
  effectiveCost = def.cost,
}: Props) {
  const categoryLabel=def.id==='resonance_tower'?'Construcción arcana':CATEGORY_LABEL[def.category];
  const inspectRef = useRef(onLongInspect);
  useEffect(() => { inspectRef.current = onLongInspect; }, [onLongInspect]);
  const [holdPoint, setHoldPoint] = useState<{x:number;y:number} | null>(null);
  const holdRef = useRef<ReturnType<typeof cardHold> | null>(null);
  useEffect(() => {
    let releaseGuard: (() => void) | undefined;
    const hold = cardHold(() => {
      // A modal can retarget the compatibility click away from the card that was held.
      releaseGuard?.();
      let timer: ReturnType<typeof setTimeout>;
      const cleanup = () => { clearTimeout(timer); document.removeEventListener('click', swallow, true); document.removeEventListener('pointerup', released, true); hold.consumeClick(); };
      const swallow = (event: MouseEvent) => { event.preventDefault(); event.stopImmediatePropagation(); cleanup(); };
      const released = () => { clearTimeout(timer); timer = setTimeout(cleanup, 250); };
      document.addEventListener('click', swallow, true);
      document.addEventListener('pointerup', released, { capture: true, once: true });
      timer = setTimeout(cleanup, 10000);
      releaseGuard = cleanup;
      inspectRef.current?.();
    }, CARD_HOLD_MS, setHoldPoint);
    holdRef.current = hold;
    return () => { hold.destroy(); releaseGuard?.(); };
  }, []);
  const premiumRef = useCardPremiumEffect<HTMLDivElement>(def, 'compact', selected, !disabled);
  const origin = worldRewardIdentity(def);
  const identity = CARD_IDENTITY[def.presentation.visualKey];
  const targetIcon: Record<CardDefinition['targeting']['type'], IconName> = {
    SELF: 'arcane',
    UNIT: 'target',
    TILE: 'tile',
    LINE: 'move',
    CROSS: 'cross',
    AREA: 'target',
    CHARGE: 'melee',
    STEP: 'move',
  };
  return (
    <div
      ref={premiumRef}
      data-silence-role={responseRole}
      data-world-frozen={def.worldFrozenActive||undefined}
      data-disabled={disabled || undefined}
      data-draw-hidden={presentationHidden||undefined}
      aria-hidden={presentationHidden||undefined}
      className={`card${inspected ? ' is-inspected' : ''} ${selected ? 'is-selected' : ''} ${playable ? '' : 'is-unplayable'}`}
      data-ritual-piece={def.ritualPiece || undefined}
      data-premium={def.id === 'summon_war_drake' || undefined}
      data-origin-world={origin?.worldId}
      data-rarity={def.rarity ?? 'COMMON'}
      data-target-mode={(selected && playable && def.targeting.type !== 'SELF') || undefined}
      data-state={selected ? 'selected' : 'idle'}
      data-playable={playable}
      data-block={block?.code}
      data-card-uid={uid}
      data-element={def.presentation.element}
      data-visual-key={def.presentation.visualKey}
      data-category={def.category}
      data-family={identity?.family}

      style={
        {
          '--silence-progress': responseProgress,
          '--card-tone': identity?.tone,
          '--card-rise': `${Math.min(8, Math.abs(hotkey - (handSize + 1) / 2) * 2.5)}px`,
          '--card-tilt': `${Math.max(-4, Math.min(4, (hotkey - (handSize + 1) / 2) * 1.3))}deg`,
          '--deal-delay': `${staggerDelay(hotkey - 1, handSize, STAGGER.card)}ms`,
        } as CSSProperties
      }
      title={block || suppressTooltip ? undefined : def.rulesText}
      onClick={(event) => {
        if (holdRef.current?.consumeClick()) { event.preventDefault(); event.stopPropagation(); return; }
        if (!disabled) onClick();
      }}
      onPointerDown={(event) => {
        if (mobileCombat() && onLongInspect && !disabled && event.button === 0 && !(event.target as HTMLElement).closest('.card-selection-cancel'))
          holdRef.current?.start(event.clientX, event.clientY);
      }}
      onPointerMove={event => holdRef.current?.move(event.clientX, event.clientY)}
      onPointerUp={() => holdRef.current?.end()}
      onPointerCancel={() => holdRef.current?.cancel()}
      onContextMenu={event => { if (mobileCombat()) event.preventDefault(); }}
      onPointerEnter={onInspect && ((e) => e.pointerType === 'mouse' && matchMedia('(hover: hover) and (pointer: fine)').matches && onInspect(true))}
      onPointerLeave={onInspect && ((e) => e.pointerType === 'mouse' && onInspect(false))}
      onFocus={onInspect && (() => matchMedia('(hover: hover) and (pointer: fine)').matches && onInspect(true))}
      onBlur={onInspect && (() => onInspect(false))}
    >
      <button
        type="button"
        className="card-select-surface"
        disabled={disabled}
        aria-pressed={selected}
        aria-label={`${def.name}; ${def.heroId ? '' : 'Neutral; '} coste ${def.id==='resonance_tower'?'toda la energía y movimiento restantes':effectiveCost}; ${categoryLabel} · ${rangeText(def)}; ${def.rulesText}`}
        aria-description={responseRole === 'discard' ? 'Seleccionar esta carta como descarte para Sello del Silencio' : responseRole === 'seal' || responseRole === 'chosen' ? 'Seleccionar esta copia de Sello del Silencio para responder' : block ? `No se puede jugar: ${block.detail}` : undefined}
      />
      {block && !block.quiet && (
        <span className="card-block" aria-hidden="true">
          <span className="card-block-main">
            <GameIcon name={block.icon} />
            {block.chip}
          </span>
          {block.sub && <span className="card-block-sub">{block.sub}</span>}
        </span>
      )}
      {selected && onCancel && (
        <button
          type="button"
          className="card-selection-cancel"
          aria-label="Cancelar selección"
          title="Cancelar selección"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onCancel();
          }}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      )}
      {holdPoint && createPortal(<div className="card-hold-progress" aria-hidden="true" style={{left:holdPoint.x,top:holdPoint.y,'--hold-duration':`${CARD_HOLD_MS}ms`} as CSSProperties}>
        <svg viewBox="0 0 80 80" fill="none"><circle className="card-hold-track" cx="40" cy="40" r="32"/><circle className="card-hold-fill" cx="40" cy="40" r="32" pathLength="1"/></svg>
      </div>, document.body)}
      <span className="card-selection-aura" aria-hidden="true" />
      <span className="card-cost" data-discounted={effectiveCost < def.cost || undefined} title={def.id==='resonance_tower'?'Consume toda la energía y movimiento restantes':effectiveCost < def.cost ? `Coste original ${def.cost} · descuento activo` : undefined}>{def.id==='resonance_tower'?'*':effectiveCost}</span>
      <span className="card-class-icon" aria-hidden="true">
        {def.ritualPiece ? (
          <RitualGlyph
            family={
              def.id.startsWith('mark_')
                ? 'MAJOR'
                : def.id.startsWith('seal_')
                  ? 'LEGENDARY'
                  : 'MINOR'
            }
          />
        ) : (
          <GameIcon name={CATEGORY_ICON[def.category]} />
        )}
      </span>
      <span className="card-hotkey">{hotkey}</span>
      <span className="card-art" aria-hidden="true">
        <CardPremiumFx def={def} />
        <SpellArt cardId={def.id} spell={def.presentation.visualKey} /><CardTypeVisual card={def} showIcon={false} />
        <CardOriginBadge card={def} />
      </span>
      <span className="card-name">{def.name}</span>
      <span className="card-rarity-slot" aria-hidden="true">
        {origin ? `◆ RARA · ${origin.name}` : def.id === 'summon_war_drake' ? '◆ RARA' : null}
      </span>
      <span className="card-details">
        <span className="card-meta">
          <GameIcon name={targetIcon[def.targeting.type]} />
          {categoryLabel} · {rangeText(def)}
        </span>
        <span className="card-category">{categoryLabel}</span>
        <span className="card-quick-meta" title={`${categoryLabel} · ${rangeText(def)}`}>
          <GameIcon name={CATEGORY_ICON[def.category]}/><span className="hand-role">{categoryLabel} · </span>{{SELF:'Tú',UNIT:'Unidad',TILE:'Casilla',LINE:'Línea',CROSS:'Cruz',AREA:'Área',CHARGE:'Carga',STEP:'Paso'}[def.targeting.type]}{'range' in def.targeting ? ` ${def.targeting.range}` : ''}
        </span>
        <CardPattern targeting={def.targeting} />
      </span>
      {def.worldFrozenActive&&<span className="card-world-badge" aria-label="Potenciada por Mundo Gélido">🌨</span>}
      <span className="card-summary">{compactText(def.rulesText)}</span>
      <span className="card-text">{def.rulesText}</span>
    </div>
  );
}
