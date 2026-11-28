import { CLOUD_CONFIG, cloudEnabled } from '../cloud/config';
import { request } from '../cloud/http';
import { loadSession } from '../cloud/session';
import type { CustomMapBody, MapStatus } from '../../game/maps/custom-map';

/** The owner's view of one map (server-computed status; the share code never grants edits). */
export interface OwnMap {
  id: string;
  revision: number;
  status: MapStatus;
  shareCode: string;
  createdAt: number;
  updatedAt: number;
  source: { revision: number | null } | null;
  map: CustomMapBody;
}
export interface SharedMap {
  code: string;
  revision: number;
  status: MapStatus;
  updatedAt: number;
  map: CustomMapBody;
}

const base = '/api/tactics/maps';
const token = () => loadSession()?.token ?? null;
const call = <T>(path: string, method = 'GET', body?: unknown) =>
  request<T>(CLOUD_CONFIG.apiUrl, base + path, { method, body, token: token(), timeoutMs: CLOUD_CONFIG.timeoutMs });

export const mapsCloudAvailable = () => cloudEnabled() && !!token();

export const mapsApi = {
  list: () => call<{ maps: OwnMap[] }>(''),
  create: (map: CustomMapBody) => call<{ map: OwnMap }>('', 'POST', { map }),
  save: (id: string, baseRevision: number, map: CustomMapBody) =>
    call<{ map: OwnMap; unchanged?: boolean }>(`/${encodeURIComponent(id)}`, 'PUT', { baseRevision, map }),
  duplicate: (id: string) => call<{ map: OwnMap }>(`/${encodeURIComponent(id)}/duplicate`, 'POST'),
  remove: (id: string) => call<{ deleted: true }>(`/${encodeURIComponent(id)}`, 'DELETE'),
  shared: (code: string) => call<{ shared: SharedMap }>(`/shared/${encodeURIComponent(code.trim().toUpperCase())}`),
  importCode: (code: string) => call<{ map: OwnMap }>('/import', 'POST', { code: code.trim().toUpperCase() }),
};
