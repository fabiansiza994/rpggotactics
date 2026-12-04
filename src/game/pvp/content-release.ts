/** Existing protocol: each client can resume rooms from its own or earlier certified release. */
export const CONTENT_RELEASE = 'thunder-balance-1';
export const PREVIOUS_CONTENT_RELEASE = 'winter-dominion-1';
export const LEGACY_CONTENT_RELEASE = 'thunder-release-2';
const RELEASES = [LEGACY_CONTENT_RELEASE, 'beasts-release-1', 'scout-siege-release-1', 'market-boxes-release-1', 'frozen-battlefield-3','winter-heart-2','competitive-zones-1','dark-light-1', 'darkness-expanded-1', PREVIOUS_CONTENT_RELEASE, 'universal-cards-1', 'arcane-power-1', 'thunder-incarnation-2', 'resonance-tower-1', 'ancestral-support-1', 'ancestral-secrets-2', 'ancestral-interaction-1', 'ancestral-ritual-fix-1', CONTENT_RELEASE] as const;
export const isSupportedContentRelease = (value: unknown): value is string =>
  typeof value === 'string' && RELEASES.some(release => release === value);
export const supportsRoomRelease = (client: string | undefined, room: string): boolean =>
  isSupportedContentRelease(client) && isSupportedContentRelease(room) &&
  (room !== CONTENT_RELEASE || client === CONTENT_RELEASE) &&
  ((client === CONTENT_RELEASE || client === 'universal-cards-1' || client === 'arcane-power-1' || client === 'thunder-incarnation-2' || client==='resonance-tower-1' || client==='ancestral-support-1'||client==='ancestral-secrets-2'||client==='ancestral-interaction-1'||client==='ancestral-ritual-fix-1') === (room === CONTENT_RELEASE || room === 'universal-cards-1' || room === 'arcane-power-1' || room === 'thunder-incarnation-2' || room==='resonance-tower-1' || room==='ancestral-support-1'||room==='ancestral-secrets-2'||room==='ancestral-interaction-1'||room==='ancestral-ritual-fix-1')) &&
  RELEASES.indexOf(client as typeof RELEASES[number]) >= RELEASES.indexOf(room as typeof RELEASES[number]);

/** Missing response identifies the oldest supported Worker; never upgrade a persisted room. */
export function roomConnectionRelease(value: unknown): string {
  if(value == null)return LEGACY_CONTENT_RELEASE;
  if(isSupportedContentRelease(value))return value;
  throw new Error('CLIENT_UPDATE_REQUIRED');
}

/** The preceding Universal snapshot keeps its original calculation because its power marker
 * is absent. Other historical rule engines remain unsupported here; never upgrade on rehydrate. */
export const canRunRoomRules = (room: { game: unknown; result: unknown; rulesRelease?: string }): boolean =>
  !room.game || !!room.result || ((room.rulesRelease === 'ranked-legendary-1' && (room.game as {legendary?:{version?:string}})?.legendary?.version==='ranked-legendary-1') || room.rulesRelease === CONTENT_RELEASE || room.rulesRelease === 'universal-cards-1' || room.rulesRelease === 'arcane-power-1' || room.rulesRelease === 'thunder-incarnation-2' || room.rulesRelease==='resonance-tower-1' || room.rulesRelease==='ancestral-support-1'||room.rulesRelease==='ancestral-secrets-2'||room.rulesRelease==='ancestral-interaction-1'||room.rulesRelease==='ancestral-ritual-fix-1');
