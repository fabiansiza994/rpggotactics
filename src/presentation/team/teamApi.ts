import { READINESS_PROTOCOL } from '../../protocol/battleReadiness';
import { CLOUD_CONFIG } from '../cloud/config';
import { loadSession } from '../cloud/session';
import { contentReleaseUrl } from '../cloud/contentRelease';
import { useBattleStore } from '../store/battleStore';
import type { GameState, GameEvent } from '../../game';
import type { TeamView } from '../../game/team/team-battle';
import type { CustomMapBody } from '../../game/maps/custom-map';

/** Must match the Worker (server/src/teamBattle.ts): old clients never reach a 2v2 room. */
export const TEAM_PROTOCOL = 'team-battles-1';

export type TeamSeatSnapshot =
  | { seat: number; label: string; team: 0 | 1; empty: true }
  | { seat: number; label: string; team: 0 | 1; empty?: undefined; name: string; heroId: string; deckId?: string; avatarId: string | null; frameId: string | null; titleId: string | null; ready: boolean; connected: boolean; host: boolean; status: 'ACTIVE' | 'DEFEATED' | 'ABANDONED' | 'DECKED_OUT' | 'DISCONNECTED' | null; reconnectDeadline?: number | null };
export interface TeamSnapshot {
  kind: 'TEAM_2V2';
  code: string;
  matchId: string;
  version: number;
  expiresAt: number;
  deadline: number | null;
  turnRemainingMs: number | null;
  turnPausedMs?: number | null;
  /** Own disconnection budget left (server-measured, ms). */
  disconnectBudgetMs?: number | null;
  host: number;
  mapId: string;
  customMap: { ref: string; name: string; revision: number; map: CustomMapBody } | null;
  preparation?: { id: string; phase: 'PREPARING' | 'ACTIVE' | 'ABORTED'; deadline: number; activeAt?: number; ready: boolean };
  seat: number;
  seats: TeamSeatSnapshot[];
  result: { winnerTeam: 0 | 1 | -1; reason: string; finishedAt: number } | null;
  rewards: 'NONE';
  game: (GameState & { team: TeamView }) | null;
  events: GameEvent[];
}
export interface TeamHistoryEntry {
  matchId: string; seat: number; team: number; result: 'WIN' | 'LOSS' | 'DRAW'; mapId: string; mapKind: 'OFFICIAL' | 'CUSTOM'; reason: string; rounds: number; finishedAt: number;
  players: { seat: number; team: number; heroId: string; status: string; name: string }[];
}
export interface TeamInviteView { inviteId: string; from: string; to: string; mode: 'TEAM_2V2'; mapId: string; status: string; code: string; expiresAt: number; customMap: { name: string; revision: number } | null }

/** Authenticated call to `/api/tactics/team/*` (or another Tactics path when `absolute`). */
export async function teamApi<T = TeamSnapshot>(path: string, body?: unknown, absolute = false): Promise<T> {
  const session = loadSession();
  if (!session) throw Error('Inicia sesión para jugar en línea.');
  if (path === 'ready') {
    const capability = await fetch(CLOUD_CONFIG.apiUrl + '/api/tactics/availability', { cache: 'no-store' });
    const state = await capability.json();
    if (!capability.ok || state.readinessProtocol !== READINESS_PROTOCOL) throw Error('Actualización en curso. Recarga el juego antes de iniciar otro combate.');
  }
  const base = CLOUD_CONFIG.apiUrl + (absolute ? path : '/api/tactics/team/' + path);
  const url = new URL(contentReleaseUrl(base));
  url.searchParams.set('readinessProtocol', READINESS_PROTOCOL);
  url.searchParams.set('teamProtocol', TEAM_PROTOCOL);
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    if (loadSession()?.token === session.token) useBattleStore.getState().sessionExpired();
    throw Error('Tu sesión venció. Inicia sesión de nuevo para reconectar.');
  }
  if (!res.ok) throw Object.assign(new Error(data.error?.message ?? 'No se pudo conectar.'), { status: res.status, code: data.error?.code as string | undefined });
  return data as T;
}

export const teamInvites = {
  list: () => teamApi<{ teamInvites?: { incoming: TeamInviteView[]; outgoing: TeamInviteView[] }; friends?: { username: string; presence?: string }[] }>('/api/tactics/social/overview', undefined, true),
  send: (username: string, teamCode: string) => teamApi<{ invite: TeamInviteView }>('/api/tactics/social/team-invites', { username, teamCode }, true),
  act: (inviteId: string, action: 'accept' | 'reject' | 'cancel') => teamApi<{ code?: string }>(`/api/tactics/social/team-invites/${inviteId}/${action}`, {}, true),
};
