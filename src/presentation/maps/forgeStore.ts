import { create } from 'zustand';
import {
  sanitizeCustomMap,
  serializeCustomMap,
  type CustomMapBody,
  type MapSymmetry,
  type MapTeam,
  type MapTileChar,
} from '../../game/maps/custom-map';

/** The map open in the editor. `savedText` = last body the server confirmed (null = never saved). */
export interface ForgeDraft {
  mapId: string | null;
  revision: number | null;
  shareCode: string | null;
  body: CustomMapBody;
  savedText: string | null;
}
export type ForgeTool = { kind: 'BRUSH' } | { kind: 'ERASE' } | { kind: 'SPAWN'; team: MapTeam };

const HISTORY_CAP = 100;
const STORAGE_KEY = 'rpg-go-tactics:map-forge-draft';

interface ForgeState {
  draft: ForgeDraft | null;
  past: CustomMapBody[];
  future: CustomMapBody[];
  /** True between pointer-down and pointer-up: a drag is ONE undo step. */
  stroking: boolean;
  tool: ForgeTool;
  brush: MapTileChar;
  symmetry: MapSymmetry;
  open(draft: ForgeDraft): void;
  close(): void;
  /** Applies an edit. Outside a stroke each edit is its own undo step. */
  edit(next: (body: CustomMapBody) => CustomMapBody): void;
  beginStroke(): void;
  endStroke(): void;
  undo(): void;
  redo(): void;
  markSaved(mapId: string, revision: number, shareCode: string, body: CustomMapBody): void;
  setTool(tool: ForgeTool): void;
  setBrush(ch: MapTileChar): void;
  setSymmetry(symmetry: MapSymmetry): void;
}

/** The working draft survives a sandbox battle or a reload of this tab (never another viewer). */
function persist(draft: ForgeDraft | null) {
  try {
    if (draft) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: the draft only lives in memory */
  }
}
function restore(): ForgeDraft | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as ForgeDraft;
    const body = sanitizeCustomMap(value.body);
    if (!body.ok) return null;
    return {
      mapId: typeof value.mapId === 'string' ? value.mapId : null,
      revision: typeof value.revision === 'number' ? value.revision : null,
      shareCode: typeof value.shareCode === 'string' ? value.shareCode : null,
      savedText: typeof value.savedText === 'string' ? value.savedText : null,
      body: body.body,
    };
  } catch {
    return null;
  }
}

export const useForgeStore = create<ForgeState>((set, get) => ({
  draft: restore(),
  past: [],
  future: [],
  stroking: false,
  tool: { kind: 'BRUSH' },
  brush: 'C',
  symmetry: 'NONE',
  open(draft) {
    set({ draft, past: [], future: [], stroking: false });
    persist(draft);
  },
  close() {
    set({ draft: null, past: [], future: [], stroking: false });
    persist(null);
  },
  edit(next) {
    const { draft, stroking, past } = get();
    if (!draft) return;
    const body = next(draft.body);
    if (body === draft.body || serializeCustomMap(body) === serializeCustomMap(draft.body)) return;
    const updated = { ...draft, body };
    set({ draft: updated, future: [], ...(stroking ? {} : { past: [...past, draft.body].slice(-HISTORY_CAP) }) });
    persist(updated);
  },
  beginStroke() {
    const { draft, past } = get();
    if (!draft) return;
    set({ stroking: true, past: [...past, draft.body].slice(-HISTORY_CAP), future: [] });
  },
  endStroke() {
    const { draft, past } = get();
    // A click that changed nothing leaves no empty undo step behind.
    if (draft && past.length && serializeCustomMap(past[past.length - 1]!) === serializeCustomMap(draft.body))
      set({ past: past.slice(0, -1) });
    set({ stroking: false });
  },
  undo() {
    const { draft, past, future } = get();
    if (!draft || !past.length) return;
    const body = past[past.length - 1]!;
    const updated = { ...draft, body };
    set({ draft: updated, past: past.slice(0, -1), future: [draft.body, ...future].slice(0, HISTORY_CAP) });
    persist(updated);
  },
  redo() {
    const { draft, past, future } = get();
    if (!draft || !future.length) return;
    const body = future[0]!;
    const updated = { ...draft, body };
    set({ draft: updated, past: [...past, draft.body].slice(-HISTORY_CAP), future: future.slice(1) });
    persist(updated);
  },
  markSaved(mapId, revision, shareCode, body) {
    const { draft } = get();
    if (!draft) return;
    // The stored (normalized: trimmed name) body becomes the working body.
    const updated = { ...draft, mapId, revision, shareCode, body, savedText: serializeCustomMap(body) };
    set({ draft: updated });
    persist(updated);
  },
  setTool: (tool) => set({ tool }),
  setBrush: (brush) => set({ brush, tool: { kind: 'BRUSH' } }),
  setSymmetry: (symmetry) => set({ symmetry }),
}));

export const draftDirty = (draft: ForgeDraft | null) => !!draft && draft.savedText !== serializeCustomMap(draft.body);
