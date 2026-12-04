import { GLACIAL_TILE_MS, glacialDuration } from './glacialStormRecipe';
import { SECTION_SPIN_MS } from '../motion/sectionTiming';
import { isThunderAddition } from './thunderExpansionRecipe';
import type { GameEvent } from '../../game';
import { resolutionTiming } from './resolutionProfiles';
import { TURN } from '../motion/tokens.ts';
import { isArrowVisual, specialArrow } from '../assets/archerHuntVisuals';

export type CueKind = 'incarnationCharge' | 'arcaneReveal' | 'ritualCircle' | 'cast' | 'projectile' | 'spellImpact' | 'move' | 'event' | 'reactionPrepare' | 'attackImpact' | 'commit';
export interface VisualCue {
  at: number;
  kind: CueKind;
  event: GameEvent;
  duration: number;
  key: string;
}
/** Timing only. Coordinates, recipients and outcomes remain the original event payloads. */
export function compileTimeline(
  events: readonly GameEvent[],
  visualKey: (cardId: string) => string,
  reduced: boolean,
  _readable = false,
  revealDuration?: (event: GameEvent) => number,
): { cues: VisualCue[]; duration: number } {
  // Public card anticipation and inter-action pauses share the existing visual queue.
  const cues: VisualCue[] = [];
  let cursor = 0,
    effectAt = 0,
    lastDamageAt = 0,
    recoveryUntil = 0;
  let legendaryCharge=false;
  let spell: {
    start: number;
    impact: number;
    end: number;
    key: string;
    cast: number;
    travel: number;
    path?: {x:number;y:number}[];
  } | null = null;
  const add = (at: number, kind: CueKind, event: GameEvent, duration = 0, key = spell?.key ?? '') =>
    cues.push({ at, kind, event, duration, key });
  for (const event of events) {
    if(event.type==='ANCESTRAL_TRIGGER'){const start=Math.max(cursor,recoveryUntil,effectAt);const length=reduced?220:event.kind==='DRAIN'?1200:1500;add(start,'event',event,length,'ancestral-trigger');effectAt=cursor=start+(reduced?100:event.kind==='DRAIN'?750:event.kind==='EXPLODE'?650:500);recoveryUntil=start+length;}
    else if(event.type==='LEGENDARY_ABILITY'){spell=null;const start=Math.max(cursor,recoveryUntil);add(start,'event',event,reduced?150:600,'legendary-prepare');if(event.stage!=='ANNOUNCE')add(start+(reduced?80:600),'event',event,reduced?180:1300,'legendary-impact');effectAt=start+(reduced?100:event.ability==='ABYSS_SPEAR'?1050:600);cursor=effectAt;recoveryUntil=start+(reduced?300:1900);legendaryCharge=event.bossId==='ogre_king'&&event.ability==='ROYAL_CHARGE'&&event.stage==='EXECUTE';if(legendaryCharge)recoveryUntil=effectAt;}
    else if(event.type==='CARDS_EXCHANGED'){const at=Math.max(effectAt,cursor);add(at,'event',event,reduced?160:800,'goblin-barter');cursor=effectAt=at+(reduced?160:800);}
    else if(event.type==='REDEMPTION_SUPPORT'){const start=Math.max(cursor,recoveryUntil);add(start,'event',event,reduced?90:480,'redemption-support');cursor=effectAt=start+(reduced?90:480);}
    else if (event.type === 'REAPER_DISPOSITION' && event.disposition === 'REBEL') {
      add(cursor, 'event', event, reduced ? 60 : 580); cursor += reduced ? 60 : 580; effectAt = cursor;
    } else if(event.type==='CARD_NEGATED'){
      const start=Math.max(cursor,recoveryUntil),total=reduced?180:900;
      add(start,'event',event,reduced?120:800,'negate-card');
      add(start+(reduced?30:220),'event',event,reduced?100:650,'negate-seal');
      cursor=effectAt=start+total;
    } else if (event.type === 'CARD_CURSE_TRIGGERED') {
      const start = Math.max(cursor, recoveryUntil), total = reduced ? 220 : 1150;
      add(start, 'event', event, reduced ? 140 : 850, 'curse-card');
      add(start + (reduced ? 40 : 260), 'event', event, reduced ? 100 : 620, 'curse-smoke');
      add(start + (reduced ? 140 : 800), 'event', event, reduced ? 80 : 350, 'curse-beam');
      cursor = effectAt = start + total;
    } else if(event.type==='WINTER_PULSE'){
      const start=Math.max(cursor,recoveryUntil);add(start,'event',event,reduced?60:240,'winter-gust');cursor=effectAt=start+(reduced?60:240);recoveryUntil=Math.max(recoveryUntil,start+(reduced?160:1500));
    } else if(event.type==='SNOWBALL_FIRED'){
      const start=Math.max(cursor,recoveryUntil,effectAt),prepare=reduced?40:180,travel=reduced?100:420;
      add(start,'event',event,prepare,'snowball');add(start+prepare,'projectile',event,travel,'snowball');
      cursor=effectAt=start+prepare+travel;recoveryUntil=cursor;
    } else if (event.type === 'GLYPH_ACTIVATED') {
      cursor=Math.max(cursor,recoveryUntil);add(cursor,'event',event);
      cursor+=event.kind==='eternal_winter_heart'?(reduced?180:660):(reduced?60:180);effectAt=cursor;
    } else if (event.type === 'COUNTER_ATTACK') {
      // Reactions are separate visual actions, not another simultaneous hit.
      // The authoritative event sequence/payload remains untouched.
      const start = Math.max(cursor, effectAt, lastDamageAt + (reduced ? 100 : 220));
      const prepare = reduced ? 40 : 120, attack = reduced ? 80 : 200;
      add(start, 'reactionPrepare', event, prepare);
      add(start + prepare, 'event', event, attack);
      cursor = effectAt = start + prepare + attack;
      add(cursor, 'attackImpact', event);
      recoveryUntil = cursor + (reduced ? 120 : 240);
      if (spell) spell.end = Math.max(spell.end, recoveryUntil);
    } else if(event.type==='FORM_CHANGED') {
      const at=spell?effectAt:cursor,duration=reduced?120:360;
      add(at,'event',event,duration);
      recoveryUntil=Math.max(recoveryUntil,at+duration);
    } else if (event.type === 'UNIT_DEFEATED') {
      const stormIndex=spell?.key==='glacial_storm'&&spell.path?spell.path.findIndex(p=>p.x===event.pos.x&&p.y===event.pos.y):-1;
      const tileImpact=stormIndex>=0?spell!.impact+(reduced?0:stormIndex*GLACIAL_TILE_MS):(spell?effectAt:cursor);
      const at = Math.max(tileImpact,lastDamageAt) + (reduced ? 40 : 120);
      const duration = reduced ? 160 : event.reason==='MELT'?900:event.reason==='FIRE'?450:600;
      add(at, 'event', event, duration);
      add(at + duration, 'commit', event);
      recoveryUntil = Math.max(recoveryUntil, at + duration);
    } else if (event.type === 'CARD_PLAYED') {
      cursor = Math.max(cursor, recoveryUntil);
      const reveal = Math.max(0, revealDuration?.(event) ?? 0);
      if(reveal){add(cursor,'arcaneReveal',event,reveal);cursor+=reveal;}
      const key = event.cardId==='thunder_incarnation'?'thunder_incarnation':specialArrow(event.cardId) ? event.cardId : visualKey(event.cardId);
      const resolvedIndex = events.indexOf(event);
      const nextResolution = events.slice(resolvedIndex + 1).findIndex(e => e.type === 'CARD_RESOLVED');
      const ownEvents = events.slice(resolvedIndex + 1, nextResolution < 0 ? undefined : resolvedIndex + 1 + nextResolution);
      const timing = resolutionTiming(key, reduced, ownEvents.some(e => e.type === 'UNIT_SPAWNED' && e.kind === 'SUMMON'));
      const cast = Math.max(isArrowVisual(key) && !reduced ? Math.max(300,timing.cast) : timing.cast, _readable && !reduced ? 420 : 0);
      const travel = isArrowVisual(key) && !reduced ? Math.max(220,timing.travel) : timing.travel;
      spell = {
        start: cursor,
        impact: cursor + cast + travel,
        end: cursor + cast + travel + timing.aftermath + timing.read,
        key,
        cast,
        travel,
        ...(key==='glacial_storm'?{path:event.affectedTiles}:{}),
      };
      if(event.cardId==='dark_abyss_gaze')spell.end=Math.max(spell.end,spell.impact+(reduced?180:850));
      if(key==='glacial_storm')spell.end=Math.max(spell.end,spell.impact+glacialDuration(event.affectedTiles.length,reduced));
      effectAt = spell.impact;
      add(cursor, 'cast', event, cast);
      // LINE cards emit PROJECTILE_LAUNCHED themselves; UNIT shots need the cue here.
      const lineShot = event.direction !== null && event.affectedTiles.length > 1;
      if (((['magic_missile', 'fireball', 'thunder_discharge', 'chain_lightning', 'tempest_judgment', 'storm_crown'].includes(key)) && !ownEvents.some(e => e.type === 'PROJECTILE_LAUNCHED')) || (isArrowVisual(key) && !lineShot)) add(cursor + cast, 'projectile', event, travel);
      if (isThunderAddition(key) && !ownEvents.some(e=>e.type==='PROJECTILE_LAUNCHED')) add(cursor+cast,'projectile',event,travel);
      if (key==='frost_comet') add(cursor+cast,'projectile',event,travel);
      if (key==='paralyzing_pulse') add(cursor+cast,'projectile',event,travel);
      add(spell.impact, 'spellImpact', event, event.cardId==='dark_abyss_gaze' ? (reduced?180:850) : key === 'magic_missile' || isArrowVisual(key) ? 130 : 220);
    } else if (event.type === 'ARROW_REBOUNDED') {
      // Each authoritative hop flies before its damage is projected. No invented recipients.
      const travel = reduced ? 50 : 180;
      const start = Math.max(effectAt, lastDamageAt);
      add(start, 'projectile', event, travel, 'rebound_arrow');
      effectAt = start + travel;
      add(effectAt, 'event', event, 0, 'rebound_arrow');
    } else if (event.type === 'RITUAL_ACTIVATED') {
      const four = event.pieces.length === 4;
      const total = four ? (reduced ? 900 : 3000) : reduced ? 240 : event.tier === 'MAJOR' ? 1200 : 950;
      spell = {start:cursor,impact:cursor+(four ? (reduced ? 350 : 1800) : reduced?80:450),end:cursor+total,key:`ritual:${event.ritualId}`,cast:0,travel:0};
      add(cursor,'event',event,total);
      if (four) add(cursor + (reduced ? 250 : 1350), 'ritualCircle', event, reduced ? 200 : 650);
      effectAt=spell.impact;
    } else if(event.type==='RITUAL_RESOLVED') {
      cursor=Math.max(cursor,spell?.end??effectAt);add(cursor,'event',event);spell=null;
    } else if (event.type === 'UNIT_SPAWNED'  && event.kind === 'SUMMON') {
      const at = (spell ? effectAt : cursor) + (reduced ? 40 : 150);
      add(at, 'event', event, reduced ? 120 : 600);
      if (spell) spell.end = Math.max(spell.end, at + (reduced ? 240 : 840));
      else cursor = at + (reduced ? 240 : 840);
    } else if (event.type === 'SUMMON_CAPACITY_CHANGED') {
      // Vínculo Prohibido: the seal locks in after the sacrifice has been read.
      const at = (spell ? effectAt : cursor) + (reduced ? 60 : 420);
      add(at, 'event', event, reduced ? 160 : 620);
      if (spell) spell.end = Math.max(spell.end, at + (reduced ? 160 : 620));
      else cursor = at + (reduced ? 160 : 620);
    } else if (event.type === 'SUMMON_BREATH') {
      add(cursor, 'event', event, reduced ? 120 : 480, 'primordial_breath');
      cursor += reduced ? 40 : 120;
      effectAt = cursor;
      add(cursor,'attackImpact',event);
    } else if (event.type === 'SUMMON_ATTACKED') {
      const next=events[events.indexOf(event)+1];
      if(next?.type==='SNOWBALL_FIRED'&&next.unitId===event.unitId&&next.targetId===event.targetId)continue;
      cursor = Math.max(cursor, recoveryUntil);
      add(cursor, 'event', event, reduced ? 40 : 180);
      cursor += reduced ? 40 : 180;
      effectAt = cursor;
      add(cursor,'attackImpact',event);
    } else if (event.type === 'PROJECTILE_LAUNCHED') {
      // Storm has its own travelling front; do not add a second generic blue projectile.
      if(spell?.key==='glacial_storm')continue;
      add((spell?.start ?? cursor) + (spell?.cast ?? 0), 'projectile', event, spell?.travel ?? 100);
    } else if (event.type === 'CARD_RESOLVED') {
      cursor = Math.max(spell?.end ?? cursor, effectAt, recoveryUntil);
      add(cursor, 'event', event);
      spell = null;
      if (_readable && !reduced) cursor += 220;
    } else if (
      event.type === 'UNIT_MOVED' ||
      event.type === 'UNIT_PUSHED' ||
      event.type === 'UNIT_TELEPORTED'
    ) {
      const at = Math.max(spell ? effectAt : cursor, recoveryUntil);
      const duration =
        event.type === 'UNIT_MOVED' && (event.mode === 'WALK'||event.mode==='SLIDE'||(legendaryCharge&&event.mode==='CHARGE'))
          ? Math.max(1, event.path.length) * (reduced ? 100 : 300)
          : reduced
            ? 0
            : event.type === 'UNIT_TELEPORTED'
              ? 230
              : event.type === 'UNIT_PUSHED'
                ? 140
                : spell?.key === 'warrior_charge' || spell?.key === 'ram'
                  ? 320
                  : 160;
      add(at, 'move', event, duration);
      if(legendaryCharge&&event.type==='UNIT_MOVED'){recoveryUntil=Math.max(recoveryUntil,at+duration+(reduced?80:300));legendaryCharge=false;}
      add(at + duration, 'event', event);
      if (spell) effectAt = at + duration;
      else {
        cursor = at + duration;
        effectAt = cursor;
      }
    } else if(event.type==='RITUAL_CARD_REVEALED'){const at=Math.max(cursor,effectAt);add(at,'event',event,reduced?400:1100);cursor=at+(reduced?400:1100);effectAt=cursor;
    } else if (event.type === 'MECHANISM_CHANGED' && event.cue === 'SECTION_ROTATED') {
      // Share the event queue: a scheduled turn must not run ahead of enemy actions.
      cursor = Math.max(cursor, effectAt, recoveryUntil, spell?.end ?? 0);
      const duration = reduced ? 0 : SECTION_SPIN_MS;
      add(cursor, 'event', event, duration);
      cursor += duration;
      effectAt = cursor;
    } else if(event.type==='THUNDER_PROXIMITY'){
      add(cursor,'incarnationCharge',event,reduced?0:180);cursor+=reduced?0:180;add(cursor,'event',event,reduced?80:250);cursor+=reduced?80:250;effectAt=cursor;
    } else if (event.type === 'TURN_STARTED') {
      // Turn banner: nothing acts (and the player gets no input) until it has been read.
      cursor = Math.max(cursor, effectAt, recoveryUntil);
      add(cursor, 'event', event); // the banner itself is CSS; only the hold gates playback
      cursor += reduced ? TURN.holdReduced : TURN.hold;
      effectAt = cursor;
    } else if (event.type === 'ENEMY_ACTION_STARTED') {
      cursor = Math.max(cursor, recoveryUntil);
      effectAt = cursor;
      add(cursor, 'event', event);
    } else if (event.type === 'ENEMY_ATTACKED') {
      const duration = reduced ? 60 : event.intentKind === 'MELEE_ATTACK' ? 200 : 70;
      add(cursor, 'event', event, duration);
      cursor += duration;
      effectAt = cursor;
      add(cursor, 'attackImpact', event);
    } else if (event.type === 'ENEMY_ACTION_ENDED') {
      cursor = Math.max(cursor + (reduced ? 60 : 180), recoveryUntil);
      add(cursor, 'event', event);
      effectAt = cursor;
    } else {
      let at = spell ? effectAt : cursor;
      if(spell?.key==='glacial_storm'&&spell.path&&'pos' in event&&event.pos){const index=spell.path.findIndex(p=>p.x===event.pos.x&&p.y===event.pos.y);if(index>=0)at=spell.impact+(reduced?0:index*GLACIAL_TILE_MS);}
      if (event.type === 'UNIT_DAMAGED') lastDamageAt = at;
      add(at, 'event', event);
    }
  }
  // Stable sort preserves causal ordering for simultaneous hits / shield breaks / deaths.
  cues.sort((a, b) => a.at - b.at);
  return {
    cues,
    duration: Math.max(
      1,
      cursor,
      recoveryUntil,
      ...cues.map((c) => c.at + c.duration + (c.event.type === 'UNIT_DAMAGED' ? 120 : 0)),
    ),
  };
}
