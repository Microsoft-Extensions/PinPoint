import { randomUUID } from 'crypto';
import * as vscode from 'vscode';
import type { Logger } from './log';
import { isValidTagList } from './tags';
import { isUriWithin, remapUri, type UriRename } from './uriUtils';

export type PinStatus = 'active' | 'orphaned' | 'missing-file';

export interface Pin {
  id: string;
  uri: string;
  relativePath: string;
  line: number;
  column: number;
  textPreview: string;
  status: PinStatus;
  note?: string;
  tags?: string[];
  createdAt: number;
  updatedAt: number;
  branch?: string;
}

export type Result<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      reason:
        | 'read-only'
        | 'budget'
        | 'outside-workspace'
        | 'untitled'
        | 'not-found'
        | 'invalid';
    };

export interface PinChangeEvent {
  reason: 'added' | 'removed' | 'moved' | 'status' | 'bulk';
  folderUri: string;
  branch: string;
  uris: readonly string[];
}

export interface LineUpdate {
  pinId: string;
  line: number;
  covered: boolean;
  contained: boolean;
  /** Set by reconciliation when the pin's status must change. */
  status?: PinStatus;
  /** Set by reconciliation when the preview must be refreshed. */
  textPreview?: string;
  /** The change ended on this pin's line: its content is intact but may be merged with the line above. */
  merged?: boolean;
}

export const DEFAULT_BRANCH = 'default';
export const MAX_PREVIEW_LENGTH = 200;
export const MAX_NOTE_LENGTH = 2000;

export function normalizePreview(text: string, max = MAX_PREVIEW_LENGTH): string {
  const flat = text.replace(/[\r\n]+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

interface FolderState {
  activeBranch: string;
  pins: Map<string, readonly Pin[]>;
}

export const STATE_KEY = 'pinpoint.state';
export const STATE_VERSION = '1.0.0';
export const FLUSH_DELAY_MS = 500;
const MAX_WRITE_RETRIES = 3;
export const BUDGET_WARN_BYTES = 128 * 1024;
export const BUDGET_MAX_BYTES = 512 * 1024;
export const REDUCED_PREVIEW_LENGTH = 100;

export interface PersistedState {
  version: string;
  folders: Record<string, { activeBranch: string; pins: Record<string, Pin[]> }>;
}

/** Pure migrations keyed by the major version they upgrade *from*. Empty until a 2.x exists. */
const MIGRATIONS = new Map<number, (doc: PersistedState) => PersistedState>();

export function parseMajor(version: unknown): number | undefined {
  if (typeof version !== 'string') {
    return undefined;
  }
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  return m ? Number(m[1]) : undefined;
}

const PIN_STATUSES: readonly string[] = ['active', 'orphaned', 'missing-file'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasScheme(uri: string): boolean {
  try {
    return vscode.Uri.parse(uri, true).scheme !== '';
  } catch {
    return false;
  }
}

interface DecodeResult {
  mode: 'absent' | 'corrupt' | 'read-only' | 'ok';
  folders: Map<string, FolderState>;
  repairs: number;
}

/** Validates untrusted stored data (data-model §7). Never throws. */
function decodeState(
  raw: unknown,
  now: number,
  log: (message: string) => void,
): DecodeResult {
  const folders = new Map<string, FolderState>();
  if (raw === undefined || raw === null) {
    return { mode: 'absent', folders, repairs: 0 };
  }
  if (!isRecord(raw) || !isRecord(raw.folders)) {
    return { mode: 'corrupt', folders, repairs: 0 };
  }
  let major = parseMajor(raw.version);
  if (major === undefined) {
    return { mode: 'corrupt', folders, repairs: 0 };
  }
  const current = parseMajor(STATE_VERSION) as number;
  let doc = raw as unknown as PersistedState;
  let readOnly = false;
  if (major > current) {
    readOnly = true;
  } else {
    while (major < current) {
      const migrate = MIGRATIONS.get(major);
      if (!migrate) {
        return { mode: 'corrupt', folders, repairs: 0 };
      }
      try {
        doc = migrate(doc);
      } catch {
        return { mode: 'corrupt', folders, repairs: 0 };
      }
      major = parseMajor(doc.version) ?? current;
    }
  }

  let repairs = 0;
  const repair = (message: string): void => {
    repairs++;
    log(message);
  };
  const seenIds = new Set<string>();

  for (const [folderKey, rawFolder] of Object.entries(doc.folders as Record<string, unknown>)) {
    if (!hasScheme(folderKey) || !isRecord(rawFolder)) {
      repair(`dropped folder ${folderKey}`);
      continue;
    }
    let activeBranch = DEFAULT_BRANCH;
    if (typeof rawFolder.activeBranch === 'string' && rawFolder.activeBranch !== '') {
      activeBranch = rawFolder.activeBranch;
    } else {
      repair(`folder ${folderKey}: activeBranch reset`);
    }
    const state: FolderState = { activeBranch, pins: new Map() };
    const rawBuckets = isRecord(rawFolder.pins) ? rawFolder.pins : {};
    for (const [branch, bucket] of Object.entries(rawBuckets)) {
      if (!Array.isArray(bucket)) {
        repair(`folder ${folderKey}: dropped bucket ${branch}`);
        continue;
      }
      const pins: Pin[] = [];
      for (const rawPin of bucket as unknown[]) {
        const pin = decodePin(rawPin, branch, now, seenIds, repair);
        if (pin) {
          pins.push(pin);
        }
      }
      state.pins.set(branch, pins);
    }
    if (!state.pins.has(state.activeBranch)) {
      state.pins.set(state.activeBranch, []);
    }
    folders.set(folderKey, state);
  }
  return { mode: readOnly ? 'read-only' : 'ok', folders, repairs };
}

function decodePin(
  raw: unknown,
  branch: string,
  now: number,
  seenIds: Set<string>,
  repair: (message: string) => void,
): Pin | undefined {
  if (!isRecord(raw)) {
    repair('dropped non-object pin');
    return undefined;
  }
  if (typeof raw.id !== 'string' || raw.id === '') {
    repair('dropped pin without id');
    return undefined;
  }
  if (seenIds.has(raw.id)) {
    repair(`dropped duplicate pin id ${raw.id}`);
    return undefined;
  }
  if (typeof raw.line !== 'number' || !Number.isInteger(raw.line) || raw.line < 0) {
    repair(`dropped pin ${raw.id}: invalid line`);
    return undefined;
  }
  if (typeof raw.uri !== 'string' || !hasScheme(raw.uri)) {
    repair(`dropped pin ${raw.id}: invalid uri`);
    return undefined;
  }
  seenIds.add(raw.id);

  let status = raw.status as PinStatus;
  if (typeof status !== 'string' || !PIN_STATUSES.includes(status)) {
    repair(`pin ${raw.id}: unknown status mapped to orphaned`);
    status = 'orphaned';
  }
  const createdAt = typeof raw.createdAt === 'number' ? raw.createdAt : now;
  const pin: Record<string, unknown> = {
    ...raw,
    id: raw.id,
    uri: raw.uri,
    relativePath: typeof raw.relativePath === 'string' ? raw.relativePath : '',
    line: raw.line,
    column: 0,
    textPreview: typeof raw.textPreview === 'string' ? normalizePreview(raw.textPreview) : '',
    status,
    createdAt,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : createdAt,
    branch,
  };
  if (typeof raw.note === 'string' && raw.note !== '') {
    pin.note = raw.note.slice(0, MAX_NOTE_LENGTH);
  } else {
    delete pin.note;
  }
  if (isValidTagList(raw.tags)) {
    pin.tags = raw.tags;
  } else {
    delete pin.tags;
  }
  return Object.freeze(pin) as unknown as Pin;
}

export class PinManager implements vscode.Disposable {
  private readonly logger: Logger;
  private readonly clock: () => number;
  private readonly idFactory: () => string;
  private readonly storage: vscode.Memento;
  private readonly flushDelayMs: number;
  private readonly folders = new Map<string, FolderState>();
  /** Stored folders no longer in the workspace: kept and re-written, never shown. */
  private readonly retained = new Map<string, FolderState>();
  private readonly emitter = new vscode.EventEmitter<PinChangeEvent>();
  private readOnly = false;
  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<boolean> | undefined;
  /** Resolves false when a corrupt state could not be backed up; nothing is written then. */
  private backup: Promise<boolean> | undefined;
  private retries = 0;
  private disposed = false;
  private budgetWarned = false;

  readonly onDidChangePins: vscode.Event<PinChangeEvent> = this.emitter.event;

  constructor(deps: {
    storage: vscode.Memento;
    folders: readonly vscode.WorkspaceFolder[];
    logger: Logger;
    clock?: () => number;
    idFactory?: () => string;
    flushDelayMs?: number;
  }) {
    this.logger = deps.logger;
    this.storage = deps.storage;
    this.clock = deps.clock ?? Date.now;
    this.idFactory = deps.idFactory ?? randomUUID;
    this.flushDelayMs = deps.flushDelayMs ?? FLUSH_DELAY_MS;
    for (const folder of deps.folders) {
      this.folders.set(folder.uri.toString(), {
        activeBranch: DEFAULT_BRANCH,
        pins: new Map([[DEFAULT_BRANCH, []]]),
      });
    }
    this.load();
  }

  private load(): void {
    let raw: unknown;
    try {
      raw = this.storage.get<unknown>(STATE_KEY);
    } catch (err) {
      this.logger.error('could not read stored pins', err);
      return;
    }
    const decoded = decodeState(raw, this.clock(), (m) => this.logger.warn(`load repair: ${m}`));
    if (decoded.mode === 'corrupt') {
      const key = `${STATE_KEY}.backup.${new Date(this.clock()).toISOString()}`;
      this.logger.error(`stored pin state is corrupt; quarantined under "${key}"`);
      this.backup = Promise.resolve(this.storage.update(key, raw)).then(
        () => true,
        (err: unknown) => {
          this.logger.error('could not quarantine corrupt pin state; pins will not be saved', err);
          return false;
        },
      );
      return;
    }
    if (decoded.mode === 'read-only') {
      this.readOnly = true;
      this.logger.warn('stored pin state was written by a newer version; PinPoint is read-only');
    }
    for (const [key, state] of decoded.folders) {
      const live = this.folders.get(key);
      if (live) {
        live.activeBranch = state.activeBranch;
        live.pins = state.pins;
        for (const [branch, pins] of live.pins) {
          live.pins.set(
            branch,
            pins.map((p) => this.withRelativePath(p)),
          );
        }
      } else {
        this.retained.set(key, state);
      }
    }
    if (decoded.repairs > 0) {
      this.logger.warn(`pin state loaded with ${decoded.repairs} repair(s)`);
    }
  }

  private withRelativePath(pin: Pin): Pin {
    try {
      const relativePath = vscode.workspace.asRelativePath(
        vscode.Uri.parse(pin.uri, true),
        this.folders.size > 1,
      );
      return relativePath === pin.relativePath ? pin : Object.freeze({ ...pin, relativePath });
    } catch {
      return pin;
    }
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  getActiveBranch(folderUri: string): string {
    return this.folders.get(folderUri)?.activeBranch ?? DEFAULT_BRANCH;
  }

  pinsForFolder(folderUri: string): readonly Pin[] {
    const folder = this.folders.get(folderUri);
    return Object.freeze(folder ? [...this.activeBucket(folder)] : []);
  }

  pinsForDocument(uri: string): readonly Pin[] {
    const folderUri = this.folderFor(uri);
    const folder = folderUri === undefined ? undefined : this.folders.get(folderUri);
    if (!folder) {
      return Object.freeze([]);
    }
    const pins = this.activeBucket(folder)
      .filter((pin) => pin.uri === uri)
      .sort((a, b) => a.line - b.line || a.createdAt - b.createdAt);
    return Object.freeze(pins);
  }

  findPin(pinId: string): Pin | undefined {
    for (const folder of this.folders.values()) {
      const pin = this.activeBucket(folder).find((p) => p.id === pinId);
      if (pin) {
        return pin;
      }
    }
    return undefined;
  }

  togglePin(uri: string, line: number, textPreview: string): Result<Pin | undefined> {
    const guardResult = this.checkWritable<Pin | undefined>();
    if (guardResult) {
      return guardResult;
    }
    const folderUri = this.folderFor(uri);
    const folder = folderUri === undefined ? undefined : this.folders.get(folderUri);
    if (folderUri !== undefined && folder) {
      const bucket = this.activeBucket(folder);
      const remaining = bucket.filter((pin) => !(pin.uri === uri && pin.line === line));
      if (remaining.length !== bucket.length) {
        this.setBucket(folder, remaining);
        this.emit('removed', folderUri, folder.activeBranch, [uri]);
        return { ok: true, value: undefined };
      }
    }
    return this.createPin(uri, line, textPreview);
  }

  /**
   * Updates the live workspace-folder set after a folder was added or removed
   * (data model §6). Folders are keyed by URI and resolved lazily; an added folder
   * starts under `default` until its branch is resolved. Unknown keys are ignored.
   */
  setFolders(folders: readonly vscode.WorkspaceFolder[]): void {
    const next = new Map<string, FolderState>();
    for (const folder of folders) {
      const key = folder.uri.toString();
      const existing = this.folders.get(key) ?? this.retained.get(key);
      if (existing) {
        this.retained.delete(key);
        next.set(key, existing);
      } else {
        next.set(key, {
          activeBranch: DEFAULT_BRANCH,
          pins: new Map([[DEFAULT_BRANCH, []]]),
        });
      }
    }
    for (const [key, state] of this.folders) {
      if (!next.has(key)) {
        // A removed folder keeps its bucket, hidden, so re-adding restores its pins.
        this.retained.set(key, state);
      }
    }
    const changed = [...this.folders.keys(), ...next.keys()].filter(
      (key) => this.folders.has(key) !== next.has(key),
    );
    this.folders.clear();
    for (const [key, state] of next) {
      this.folders.set(key, state);
    }
    this.markDirty();
    // Shown pins changed for added and removed folders; listeners re-sync views and context keys.
    for (const key of changed) {
      const state = next.get(key) ?? this.retained.get(key);
      if (state) {
        const uris = [...new Set((state.pins.get(state.activeBranch) ?? []).map((p) => p.uri))];
        this.emit('bulk', key, state.activeBranch, uris);
      }
    }
  }

  /**
   * Rewrites every pin whose URI is at or beneath a renamed path (P4-05).
   *
   * Runs across every bucket of every folder: an exact match is a file rename, a
   * prefix match is a directory rename. A rename onto a path that already holds an
   * active pin on the same line merges to one record. Returns the affected document
   * URIs so callers can re-render precisely.
   */
  applyRenames(renames: readonly UriRename[]): readonly string[] {
    if (this.readOnly || renames.length === 0) {
      return [];
    }
    const affected = new Set<string>();
    const folderMoves: { from: string; to: string; state: FolderState; branch: string }[] = [];
    for (const [folderUri, state] of [...this.folders]) {
      // A rename of the workspace folder itself re-keys the bucket so its pins stay
      // reachable; a pin's folder lookup is by URI prefix, not by the stored key.
      const nextFolderUri = remapUri(folderUri, renames);
      const folderMoved = nextFolderUri !== undefined && !this.folders.has(nextFolderUri);
      const folderAffected = new Set<string>();
      for (const [branch, bucket] of state.pins) {
        const draft: Pin[] = [];
        for (const pin of bucket) {
          const target = remapUri(pin.uri, renames);
          if (target === undefined || target === pin.uri) {
            draft.push(pin);
            continue;
          }
          affected.add(pin.uri);
          affected.add(target);
          folderAffected.add(pin.uri);
          folderAffected.add(target);
          draft.push(this.rewrittenPin(pin, target));
        }
        if (draft.some((pin, index) => pin !== bucket[index])) {
          state.pins.set(branch, this.mergeDuplicatePositions(draft));
        }
      }
      if (folderMoved) {
        folderMoves.push({ from: folderUri, to: nextFolderUri, state, branch: state.activeBranch });
        continue;
      }
      if (folderAffected.size > 0) {
        this.emit('moved', folderUri, state.activeBranch, [...folderAffected]);
      }
    }
    for (const move of folderMoves) {
      this.folders.delete(move.from);
      this.folders.set(move.to, move.state);
      this.emit('moved', move.to, move.branch, [...affected]);
    }
    return [...affected];
  }

  private rewrittenPin(pin: Pin, target: string): Pin {
    let relativePath = pin.relativePath;
    try {
      const parsed = vscode.Uri.parse(target, true);
      relativePath = vscode.workspace.asRelativePath(parsed, this.folders.size > 1);
    } catch {
      // Keep the stored path; it is a display cache, not a key.
    }
    return Object.freeze({
      ...pin,
      uri: target,
      relativePath,
      updatedAt: Math.max(this.clock(), pin.updatedAt),
    });
  }

  /**
   * Demotes an `active` pin that lands on a line of the same file already covered by
   * another `active` pin, so a merging rename never leaves two active pins on one line
   * (data model §3.2). The older record keeps the line; the other becomes `orphaned`
   * and is preserved rather than silently dropped.
   */
  private mergeDuplicatePositions(bucket: readonly Pin[]): readonly Pin[] {
    const claimed = new Set<string>();
    return [...bucket]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((pin) => {
        if (pin.status !== 'active') {
          return pin;
        }
        const key = `${pin.uri}\u0000${String(pin.line)}`;
        if (!claimed.has(key)) {
          claimed.add(key);
          return pin;
        }
        return Object.freeze({
          ...pin,
          status: 'orphaned' as const,
          updatedAt: Math.max(this.clock(), pin.updatedAt),
        });
      });
  }

  /**
   * Marks every pin under a deleted path `missing-file`, keeping the record and its
   * line (P4-06). Returns the affected URIs.
   */
  markMissing(paths: readonly string[]): readonly string[] {
    if (this.readOnly || paths.length === 0) {
      return [];
    }
    const affected = new Set<string>();
    for (const [folderUri, state] of this.folders) {
      const folderAffected = new Set<string>();
      for (const [branch, bucket] of state.pins) {
        const next = bucket.map((pin) => {
          if (pin.status === 'missing-file' || !paths.some((path) => isUriWithin(pin.uri, path))) {
            return pin;
          }
          affected.add(pin.uri);
          folderAffected.add(pin.uri);
          return Object.freeze({
            ...pin,
            status: 'missing-file' as const,
            updatedAt: Math.max(this.clock(), pin.updatedAt),
          });
        });
        if (next.some((pin, index) => pin !== bucket[index])) {
          state.pins.set(branch, next);
        }
      }
      if (folderAffected.size > 0) {
        this.emit('status', folderUri, state.activeBranch, [...folderAffected]);
      }
    }
    return [...affected];
  }

  /**
   * Clears `missing-file` back to `orphaned` for every pin whose file is reachable
   * again, so a restore or branch switch reconciles instead of staying stuck
   * (P4-06). `exists` answers per URI (sync so handlers stay non-async).
   */
  clearMissing(uris: readonly string[], exists: (uri: string) => boolean): readonly string[] {
    if (this.readOnly || uris.length === 0) {
      return [];
    }
    const affected = new Set<string>();
    for (const [folderUri, state] of this.folders) {
      const folderAffected = new Set<string>();
      for (const [branch, bucket] of state.pins) {
        const next = bucket.map((pin) => {
          if (pin.status !== 'missing-file' || !exists(pin.uri)) {
            return pin;
          }
          affected.add(pin.uri);
          folderAffected.add(pin.uri);
          return Object.freeze({
            ...pin,
            status: 'orphaned' as const,
            updatedAt: Math.max(this.clock(), pin.updatedAt),
          });
        });
        if (next.some((pin, index) => pin !== bucket[index])) {
          state.pins.set(branch, next);
        }
      }
      if (folderAffected.size > 0) {
        this.emit('status', folderUri, state.activeBranch, [...folderAffected]);
      }
    }
    return [...affected];
  }

  createPin(uri: string, line: number, textPreview: string, note?: string): Result<Pin> {
    const refused = this.checkWritable<Pin>();
    if (refused) {
      return refused;
    }
    if (!Number.isInteger(line) || line < 0) {
      return { ok: false, reason: 'invalid' };
    }
    const normalizedNote = note === undefined || note === '' ? undefined : note;
    if (normalizedNote !== undefined && normalizedNote.length > MAX_NOTE_LENGTH) {
      return { ok: false, reason: 'invalid' };
    }
    let parsed: vscode.Uri;
    try {
      parsed = vscode.Uri.parse(uri, true);
    } catch {
      return { ok: false, reason: 'invalid' };
    }
    if (parsed.scheme === 'untitled') {
      return { ok: false, reason: 'untitled' };
    }
    const folderUri = this.folderFor(uri);
    const folder = folderUri === undefined ? undefined : this.folders.get(folderUri);
    if (folderUri === undefined || !folder) {
      return { ok: false, reason: 'outside-workspace' };
    }
    const bucket = this.activeBucket(folder);
    if (bucket.some((p) => p.uri === uri && p.line === line && p.status === 'active')) {
      return { ok: false, reason: 'invalid' };
    }

    const previewLength = this.previewBudget();
    if (previewLength === undefined) {
      return { ok: false, reason: 'budget' };
    }

    const now = this.clock();
    const pin: Pin = Object.freeze({
      id: this.idFactory(),
      uri,
      relativePath: vscode.workspace.asRelativePath(parsed, this.folders.size > 1),
      line,
      column: 0,
      textPreview: normalizePreview(textPreview, previewLength),
      status: 'active' as const,
      ...(normalizedNote !== undefined ? { note: normalizedNote } : {}),
      createdAt: now,
      updatedAt: now,
      branch: folder.activeBranch,
    });
    this.setBucket(folder, [...bucket, pin]);
    this.emit('added', folderUri, folder.activeBranch, [uri]);
    return { ok: true, value: pin };
  }

  removePin(pinId: string): Result<boolean> {
    const refused = this.checkWritable<boolean>();
    if (refused) {
      return refused;
    }
    for (const [folderUri, folder] of this.folders) {
      for (const [branch, bucket] of folder.pins) {
        const pin = bucket.find((p) => p.id === pinId);
        if (pin) {
          folder.pins.set(
            branch,
            bucket.filter((p) => p.id !== pinId),
          );
          this.emit('removed', folderUri, branch, [pin.uri]);
          return { ok: true, value: true };
        }
      }
    }
    return { ok: true, value: false };
  }

  setNote(pinId: string, note: string): Result<void> {
    const refused = this.checkWritable<void>();
    if (refused) {
      return refused;
    }
    if (note.length > MAX_NOTE_LENGTH) {
      return { ok: false, reason: 'invalid' };
    }
    const located = this.locateActive(pinId);
    if (!located) {
      return { ok: false, reason: 'not-found' };
    }
    if (note !== '' && this.isOverBudget()) {
      return { ok: false, reason: 'budget' };
    }
    const { folderUri, folder, pin } = located;
    const draft: Pin = { ...pin, updatedAt: Math.max(this.clock(), pin.updatedAt) };
    if (note === '') {
      delete draft.note;
    } else {
      draft.note = note;
    }
    const next: Pin = Object.freeze(draft);
    this.replacePin(folder, next);
    this.emit('status', folderUri, folder.activeBranch, [pin.uri]);
    return { ok: true, value: undefined };
  }

  /** Replaces the pin's tags; an empty list removes them. Callers validate with `parseTags`. */
  setTags(pinId: string, tags: readonly string[]): Result<void> {
    const refused = this.checkWritable<void>();
    if (refused) {
      return refused;
    }
    if (!isValidTagList([...tags])) {
      return { ok: false, reason: 'invalid' };
    }
    const located = this.locateActive(pinId);
    if (!located) {
      return { ok: false, reason: 'not-found' };
    }
    if (tags.length > 0 && this.isOverBudget()) {
      return { ok: false, reason: 'budget' };
    }
    const { folderUri, folder, pin } = located;
    const draft: Pin = { ...pin, updatedAt: Math.max(this.clock(), pin.updatedAt) };
    if (tags.length === 0) {
      delete draft.tags;
    } else {
      draft.tags = [...tags];
    }
    this.replacePin(folder, Object.freeze(draft));
    this.emit('status', folderUri, folder.activeBranch, [pin.uri]);
    return { ok: true, value: undefined };
  }

  applyUpdates(uri: string, updates: readonly LineUpdate[]): void {
    if (this.readOnly || updates.length === 0) {
      return;
    }
    const folderUri = this.folderFor(uri);
    const folder = folderUri === undefined ? undefined : this.folders.get(folderUri);
    if (folderUri === undefined || !folder) {
      return;
    }
    const byId = new Map(updates.map((u) => [u.pinId, u]));
    const now = this.clock();
    let moved = false;
    let statusChanged = false;

    const next = this.activeBucket(folder).map((pin) => {
      const update = pin.uri === uri ? byId.get(pin.id) : undefined;
      if (!update) {
        return pin;
      }
      const line = Number.isInteger(update.line) && update.line >= 0 ? update.line : pin.line;
      // missing-file takes precedence over any status the tracker proposes.
      const status =
        pin.status === 'missing-file' || update.status === undefined ? pin.status : update.status;
      const textPreview =
        update.textPreview === undefined ? pin.textPreview : normalizePreview(update.textPreview);
      if (line === pin.line && status === pin.status && textPreview === pin.textPreview) {
        return pin;
      }
      moved ||= line !== pin.line || textPreview !== pin.textPreview;
      statusChanged ||= status !== pin.status;
      return Object.freeze({
        ...pin,
        line,
        status,
        textPreview,
        updatedAt: Math.max(now, pin.updatedAt),
      });
    });

    if (!moved && !statusChanged) {
      return;
    }
    this.setBucket(folder, next);
    this.emit(moved ? 'moved' : 'status', folderUri, folder.activeBranch, [uri]);
  }

  setActiveBranch(folderUri: string, branch: string): void {
    const folder = this.folders.get(folderUri);
    if (!folder || branch === '' || folder.activeBranch === branch) {
      return;
    }
    folder.activeBranch = branch;
    // No bucket is created for an empty profile; one appears on the first pin (P4-04).
    const uris = [...new Set(this.activeBucket(folder).map((p) => p.uri))];
    this.emit('bulk', folderUri, branch, uris);
  }

  /** Writes pending changes. Serialized, never rejects. */
  async flush(): Promise<void> {
    this.clearTimer();
    // Changes made during an in-flight write still need their own write afterwards.
    while (this.inflight) {
      if (!(await this.inflight)) {
        return;
      }
    }
    if (!this.dirty || this.readOnly) {
      return;
    }
    const write = this.writeNow();
    this.inflight = write;
    try {
      await write;
    } finally {
      this.inflight = undefined;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    if (this.dirty && !this.readOnly) {
      // Memento.update applies in memory synchronously; the returned promise is not awaited.
      void this.writeNow();
    }
    this.emitter.dispose();
  }

  /** Current UTF-8 size of the serialized state, as used by the storage budget. */
  stateSizeBytes(): number {
    return Buffer.byteLength(JSON.stringify(this.serialize()), 'utf8');
  }

  private serialize(): PersistedState {
    const out: PersistedState = { version: STATE_VERSION, folders: {} };
    const put = (key: string, folder: FolderState, pruneEmpty: boolean): void => {
      const pins: Record<string, Pin[]> = {};
      let any = false;
      for (const [branch, bucket] of folder.pins) {
        if (bucket.length > 0) {
          any = true;
        }
        if (bucket.length > 0 || branch === folder.activeBranch) {
          pins[branch] = [...bucket];
        }
      }
      if (pruneEmpty && !any && folder.activeBranch === DEFAULT_BRANCH) {
        return;
      }
      out.folders[key] = { activeBranch: folder.activeBranch, pins };
    };
    for (const [key, folder] of this.retained) {
      put(key, folder, false);
    }
    for (const [key, folder] of this.folders) {
      put(key, folder, true);
    }
    return out;
  }

  /** Returns false when nothing was written; a failed write retries a bounded number of times. */
  private async writeNow(): Promise<boolean> {
    // Awaited only after a corrupt load, so dispose's write still lands synchronously otherwise.
    if (this.backup && !(await this.backup)) {
      return false; // Never overwrite a corrupt state that has no backup.
    }
    this.dirty = false;
    try {
      await this.storage.update(STATE_KEY, this.serialize());
      this.retries = 0;
      return true;
    } catch (err) {
      this.dirty = true;
      this.logger.error('could not persist pins', err);
      if (!this.disposed && this.retries < MAX_WRITE_RETRIES) {
        this.retries++;
        this.clearTimer();
        this.timer = setTimeout(() => {
          this.timer = undefined;
          void this.flush();
        }, this.flushDelayMs * 2 ** this.retries);
      }
      return false;
    }
  }

  private markDirty(): void {
    if (this.readOnly) {
      return;
    }
    this.dirty = true;
    this.retries = 0;
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, this.flushDelayMs);
  }

  private clearTimer(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  /** Applies the storage budget; returns the preview length to use, or undefined when full. */
  private previewBudget(): number | undefined {
    const size = this.stateSizeBytes();
    if (size > BUDGET_MAX_BYTES) {
      this.logger.error(`pin storage is full (${size} bytes); refusing additions`);
      return undefined;
    }
    if (size > BUDGET_WARN_BYTES) {
      if (!this.budgetWarned) {
        this.budgetWarned = true;
        this.logger.warn(`pin storage is ${size} bytes; delete unused pins to keep it small`);
      }
      return REDUCED_PREVIEW_LENGTH;
    }
    return MAX_PREVIEW_LENGTH;
  }

  /** True when the storage budget forbids adding or editing notes. */
  isOverBudget(): boolean {
    return this.stateSizeBytes() > BUDGET_MAX_BYTES;
  }

  private checkWritable<T>(): Result<T> | undefined {
    return this.readOnly ? { ok: false, reason: 'read-only' } : undefined;
  }

  private activeBucket(folder: FolderState): readonly Pin[] {
    return folder.pins.get(folder.activeBranch) ?? [];
  }

  private setBucket(folder: FolderState, pins: readonly Pin[]): void {
    folder.pins.set(folder.activeBranch, pins);
  }

  private replacePin(folder: FolderState, pin: Pin): void {
    this.setBucket(
      folder,
      this.activeBucket(folder).map((p) => (p.id === pin.id ? pin : p)),
    );
  }

  private locateActive(
    pinId: string,
  ): { folderUri: string; folder: FolderState; pin: Pin } | undefined {
    for (const [folderUri, folder] of this.folders) {
      const pin = this.activeBucket(folder).find((p) => p.id === pinId);
      if (pin) {
        return { folderUri, folder, pin };
      }
    }
    return undefined;
  }

  /** Longest workspace-folder URI that contains `uri`, or undefined when outside all of them. */
  private folderFor(uri: string): string | undefined {
    let best: string | undefined;
    for (const folderUri of this.folders.keys()) {
      const prefix = folderUri.endsWith('/') ? folderUri : `${folderUri}/`;
      if ((uri === folderUri || uri.startsWith(prefix)) && (!best || folderUri.length > best.length)) {
        best = folderUri;
      }
    }
    return best;
  }

  private emit(
    reason: PinChangeEvent['reason'],
    folderUri: string,
    branch: string,
    uris: readonly string[],
  ): void {
    this.markDirty();
    try {
      this.emitter.fire({ reason, folderUri, branch, uris: Object.freeze([...uris]) });
    } catch (err) {
      this.logger.error(`onDidChangePins listener failed (${reason})`, err);
    }
  }
}
