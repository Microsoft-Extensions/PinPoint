import * as vscode from 'vscode';
import { guard, type Logger } from './log';
import { DEFAULT_BRANCH } from './pinManager';

export type BranchReason =
  | 'ok'
  | 'no-git'
  | 'bad-gitfile'
  | 'unsupported'
  | 'unparseable-head'
  | 'invalid-name'
  | 'read-error';

export interface BranchResolution {
  /** `default`, `detached`, or a validated branch name; never empty. */
  branch: string;
  reason: BranchReason;
  /** The directory holding `HEAD`, kept for logging and for watching it. */
  gitDir?: vscode.Uri;
}

export interface BranchChange {
  folderUri: string;
  branch: string;
  previous: string;
}

export const DETACHED_BRANCH = 'detached';
export const MAX_BRANCH_NAME_LENGTH = 200;
export const MAX_GITDIR_LENGTH = 1024;
export const MAX_GITDIR_PARENT_SEGMENTS = 12;
export const HEAD_READ_TIMEOUT_MS = 2000;
export const BRANCH_DEBOUNCE_MS = 250;
export const BRANCH_STALE_MS = 5000;

const BRANCH_REF_PREFIX = 'ref: refs/heads/';
const SHA_PATTERN = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export interface ParsedHead {
  branch: string;
  kind: 'branch' | 'detached';
  /** Full SHA when detached, so a support report can name the commit (§3.4). */
  sha?: string;
}

/**
 * Parses one `HEAD` file value (branch isolation §3.1 step 3).
 * Returns `undefined` for anything that is not a branch ref or a detached SHA.
 */
export function parseHead(raw: string): ParsedHead | undefined {
  const text = raw.trim();
  if (text.startsWith(BRANCH_REF_PREFIX)) {
    const name = text.slice(BRANCH_REF_PREFIX.length).trim();
    return name === '' ? undefined : { branch: name, kind: 'branch' };
  }
  if (SHA_PATTERN.test(text)) {
    return { branch: DETACHED_BRANCH, kind: 'detached', sha: text };
  }
  return undefined;
}

/**
 * Name validation (branch isolation §3.3). Surrounding whitespace is trimmed and an
 * empty, over-long, or control-character name is rejected. Case and all other
 * characters Git allows are preserved verbatim.
 */
export function isValidBranchName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_BRANCH_NAME_LENGTH) {
    return false;
  }
  // C0 controls plus DEL break JSON round-tripping and tree rendering.
  for (let index = 0; index < trimmed.length; index++) {
    const code = trimmed.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return false;
    }
  }
  return true;
}

/** The validated, trimmed storage key, or undefined when the name is invalid. */
export function normalizeBranchName(name: string): string | undefined {
  const trimmed = name.trim();
  return isValidBranchName(trimmed) ? trimmed : undefined;
}

/**
 * Resolves a `gitdir:` pointer against the folder that contains the `.git` file
 * (branch isolation §3.6). Returns `undefined` when the value is unusable.
 *
 * `Uri.joinPath` does not resolve `..`, and `gitdir` values always use forward
 * slashes, so normalization is explicit here.
 */
export function resolveGitDir(base: vscode.Uri, pointer: string): vscode.Uri | undefined {
  const value = pointer.trim().replace(/\\/g, '/');
  if (value.length === 0 || value.length > MAX_GITDIR_LENGTH) {
    return undefined;
  }

  const rawSegments = value.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (rawSegments.filter((segment) => segment === '..').length > MAX_GITDIR_PARENT_SEGMENTS) {
    return undefined;
  }

  const driveAbsolute = /^[A-Za-z]:\//.test(value);
  const absolute = value.startsWith('/') || driveAbsolute;

  if (driveAbsolute && base.scheme === 'file') {
    return vscode.Uri.file(value);
  }

  const segments: string[] = absolute
    ? []
    : base.path.split('/').filter((segment) => segment !== '' && segment !== '.');

  for (const segment of rawSegments) {
    if (segment === '..') {
      if (segments.length === 0) {
        return undefined;
      }
      segments.pop();
    } else {
      segments.push(segment);
    }
  }

  return base.with({ path: `/${segments.join('/')}` });
}

function isNotFound(err: unknown): boolean {
  return (
    err instanceof vscode.FileSystemError &&
    (err.code === 'FileNotFound' || err.code === 'EntryNotFound')
  );
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function withTimeout<T>(promise: Thenable<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${String(timeoutMs)}ms`)), timeoutMs);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Resolves the branch for a workspace folder through `workspace.fs` (branch
 * isolation §3). Reads exactly three paths: the `.git` stat, the `.git` file's
 * `gitdir:` line when it is a file, and `<gitdir>/HEAD`.
 */
export async function resolveBranch(
  folder: vscode.WorkspaceFolder,
  logger?: Logger,
): Promise<BranchResolution> {
  return resolveBranchAt(folder.uri, logger);
}

/** `resolveBranch` for a bare folder URI, so tests and callers need no folder object. */
export async function resolveBranchAt(
  root: vscode.Uri,
  logger?: Logger,
): Promise<BranchResolution> {
  const gitUri = vscode.Uri.joinPath(root, '.git');

  let stat: vscode.FileStat;
  try {
    stat = await vscode.workspace.fs.stat(gitUri);
  } catch (err) {
    if (isNotFound(err)) {
      return { branch: DEFAULT_BRANCH, reason: 'no-git' };
    }
    logger?.warn(`could not read .git for ${root.toString()}; keeping the last branch`);
    return { branch: DEFAULT_BRANCH, reason: 'read-error' };
  }

  let gitDir: vscode.Uri;
  let headUri: vscode.Uri;

  if ((stat.type & vscode.FileType.Directory) !== 0) {
    gitDir = gitUri;
    headUri = vscode.Uri.joinPath(gitUri, 'HEAD');
  } else if ((stat.type & vscode.FileType.File) !== 0) {
    let pointer: string;
    try {
      pointer = decodeText(await vscode.workspace.fs.readFile(gitUri));
    } catch {
      return { branch: DEFAULT_BRANCH, reason: 'bad-gitfile' };
    }
    const match = /^gitdir:\s*(.+)$/m.exec(pointer);
    const resolved = match ? resolveGitDir(root, match[1].trim()) : undefined;
    if (!resolved) {
      return { branch: DEFAULT_BRANCH, reason: 'bad-gitfile' };
    }
    gitDir = resolved;
    headUri = vscode.Uri.joinPath(gitDir, 'HEAD');
  } else {
    return { branch: DEFAULT_BRANCH, reason: 'unsupported' };
  }

  let raw: string;
  try {
    raw = decodeText(
      await withTimeout(vscode.workspace.fs.readFile(headUri), HEAD_READ_TIMEOUT_MS),
    ).trim();
  } catch (err) {
    logger?.warn(
      `could not read HEAD for ${root.toString()} (${err instanceof Error ? err.message : String(err)}); ` +
        'keeping the last branch',
    );
    return { branch: DEFAULT_BRANCH, reason: 'read-error', gitDir };
  }

  const parsed = parseHead(raw);
  if (!parsed) {
    return { branch: DEFAULT_BRANCH, reason: 'unparseable-head', gitDir };
  }
  if (parsed.kind === 'detached') {
    logger?.info(`detached HEAD at ${parsed.sha ?? 'unknown commit'} in ${root.toString()}`);
    return { branch: DETACHED_BRANCH, reason: 'ok', gitDir };
  }

  const name = normalizeBranchName(parsed.branch);
  if (!name) {
    return { branch: DEFAULT_BRANCH, reason: 'invalid-name', gitDir };
  }
  return { branch: name, reason: 'ok', gitDir };
}

export interface GitBranchResolverDeps {
  logger: Logger;
  folders?: readonly vscode.WorkspaceFolder[];
  clock?: () => number;
  debounceMs?: number;
  staleMs?: number;
  /** Watch real watchers; tests that only exercise resolution pass `false`. */
  watch?: boolean;
  /** Injectable resolver so watcher/event tests need no file system. */
  resolve?: (folder: vscode.WorkspaceFolder, logger: Logger) => Promise<BranchResolution>;
}

interface CacheEntry {
  branch: string;
  gitDir?: vscode.Uri;
  resolvedAt: number;
}

type Timer = ReturnType<typeof setTimeout>;

/**
 * Tracks the current branch of every workspace folder (branch isolation §4).
 *
 * The cache is the answer for every consumer. `onDidChangeBranch` fires only when a
 * resolution differs from the cached name, so a focus-triggered re-read that finds
 * the same branch is silent. A transient read failure keeps the last branch and
 * never emits, which is what prevents pins from appearing to vanish on a bad read.
 */
export class GitBranchResolver implements vscode.Disposable {
  private readonly logger: Logger;
  private readonly clock: () => number;
  private readonly debounceMs: number;
  private readonly staleMs: number;
  private readonly watch: boolean;
  private readonly resolve: (folder: vscode.WorkspaceFolder, logger: Logger) => Promise<BranchResolution>;
  private readonly folders = new Map<string, vscode.WorkspaceFolder>();
  private readonly cache = new Map<string, CacheEntry>();
  private readonly watchers = new Map<string, vscode.FileSystemWatcher[]>();
  private readonly watcherKeys = new Map<string, string[]>();
  private readonly timers = new Map<string, Timer>();
  private readonly pending = new Set<string>();
  /** Bumped when a read starts; a read that finishes behind a newer one is dropped. */
  private readonly generation = new Map<string, number>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly emitter = new vscode.EventEmitter<BranchChange>();
  private disposed = false;

  readonly onDidChangeBranch: vscode.Event<BranchChange> = this.emitter.event;

  constructor(deps: GitBranchResolverDeps) {
    this.logger = deps.logger;
    this.clock = deps.clock ?? Date.now;
    this.debounceMs = deps.debounceMs ?? BRANCH_DEBOUNCE_MS;
    this.staleMs = deps.staleMs ?? BRANCH_STALE_MS;
    this.watch = deps.watch ?? true;
    this.resolve = deps.resolve ?? ((folder, logger) => resolveBranch(folder, logger));

    for (const folder of deps.folders ?? vscode.workspace.workspaceFolders ?? []) {
      this.folders.set(folder.uri.toString(), folder);
    }

    this.subscriptions.push(
      vscode.workspace.onDidChangeWorkspaceFolders(
        guard('branch.folders', this.logger, (event) => {
          const change = event as vscode.WorkspaceFoldersChangeEvent;
          for (const removed of change.removed) {
            this.removeFolder(removed.uri.toString());
          }
          for (const added of change.added) {
            this.folders.set(added.uri.toString(), added);
            void this.resolveFolder(added, true).catch((err) =>
              this.logger.error(`could not resolve branch for ${added.uri.toString()}`, err),
            );
          }
        }),
      ),
      vscode.window.onDidChangeWindowState(
        guard('branch.focus', this.logger, (state) => {
          if ((state as vscode.WindowState).focused) {
            void this.resolveAll().catch((err) =>
              this.logger.error('branch re-resolution on focus failed', err),
            );
          }
        }),
      ),
      vscode.window.onDidChangeActiveTextEditor(
        guard('branch.activeEditor', this.logger, (editor) => {
          const document = (editor as vscode.TextEditor | undefined)?.document;
          if (!document) {
            return;
          }
          const folder = vscode.workspace.getWorkspaceFolder(document.uri);
          if (folder && this.isStale(folder.uri.toString())) {
            void this.resolveFolder(folder, false).catch((err) =>
              this.logger.error(`could not refresh branch for ${folder.uri.toString()}`, err),
            );
          }
        }),
      ),
    );
  }

  /** Cached branch, or `default` when the folder has never resolved. */
  getBranch(folderUri: string): string {
    return this.cache.get(folderUri)?.branch ?? DEFAULT_BRANCH;
  }

  /** True while a watcher-detected change is still inside its debounce/resolution window. */
  isPending(folderUri: string): boolean {
    return this.pending.has(folderUri);
  }

  /** Resolves one folder. Without `force`, a fresh cache entry is returned as-is. */
  async resolveFolder(
    folder: vscode.WorkspaceFolder,
    force = true,
  ): Promise<BranchResolution> {
    const key = folder.uri.toString();
    this.folders.set(key, folder);
    const cached = this.cache.get(key);
    if (!force && cached && this.clock() - cached.resolvedAt < this.staleMs) {
      return { branch: cached.branch, reason: 'ok', ...(cached.gitDir ? { gitDir: cached.gitDir } : {}) };
    }
    const generation = this.nextGeneration(key);
    const result = await this.read(folder);
    return this.apply(key, folder, result, generation);
  }

  /** Re-resolves every folder; a branch that did not change emits nothing. */
  async resolveAll(): Promise<void> {
    await Promise.all([...this.folders.values()].map((folder) => this.resolveFolder(folder, true)));
  }

  /** Re-resolves only when the cached answer is older than `staleMs` (togglePin precondition). */
  async ensureFresh(folder: vscode.WorkspaceFolder): Promise<void> {
    await this.resolveFolder(folder, false);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const key of [...this.timers.keys()]) {
      this.clearTimer(key);
    }
    for (const key of [...this.watchers.keys()]) {
      this.disposeWatchers(key);
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.pending.clear();
    this.emitter.dispose();
  }

  private isStale(folderUri: string): boolean {
    const cached = this.cache.get(folderUri);
    return !cached || this.clock() - cached.resolvedAt >= this.staleMs;
  }

  private async read(folder: vscode.WorkspaceFolder): Promise<BranchResolution> {
    try {
      return await this.resolve(folder, this.logger);
    } catch (err) {
      this.logger.error(`branch resolution failed for ${folder.uri.toString()}`, err);
      return { branch: DEFAULT_BRANCH, reason: 'read-error' };
    }
  }

  private nextGeneration(key: string): number {
    const next = (this.generation.get(key) ?? 0) + 1;
    this.generation.set(key, next);
    return next;
  }

  private apply(
    key: string,
    folder: vscode.WorkspaceFolder,
    result: BranchResolution,
    generation: number,
  ): BranchResolution {
    if (this.generation.get(key) !== generation) {
      // A newer read started (or the folder was removed) while this one ran: its answer wins.
      return { ...result, branch: this.getBranch(key) };
    }
    const cached = this.cache.get(key);
    if (result.reason === 'read-error') {
      // Never cache or emit a transient fallback (§5); pins stay where they were.
      const kept = cached?.branch ?? DEFAULT_BRANCH;
      this.logger.warn(`branch for ${key} unreadable; keeping ${kept}`);
      return { ...result, branch: kept };
    }

    this.installWatchers(folder, result.gitDir);
    const previous = cached?.branch ?? DEFAULT_BRANCH;
    this.cache.set(key, { branch: result.branch, gitDir: result.gitDir, resolvedAt: this.clock() });
    if (result.branch !== previous) {
      try {
        this.emitter.fire({ folderUri: key, branch: result.branch, previous });
      } catch (err) {
        this.logger.error('onDidChangeBranch listener failed', err);
      }
    }
    return result;
  }

  private onGitEvent(key: string): void {
    if (this.disposed || !this.folders.has(key)) {
      return;
    }
    // Mark the folder before the debounce so the line tracker can ignore the
    // checkout's document reloads (§6 switch-window rule).
    this.pending.add(key);
    this.schedule(key);
  }

  private schedule(key: string): void {
    this.clearTimer(key);
    const timer = setTimeout(() => {
      this.timers.delete(key);
      void this.runWatcherResolution(key);
    }, this.debounceMs);
    this.timers.set(key, timer);
  }

  private async runWatcherResolution(key: string): Promise<void> {
    const folder = this.folders.get(key);
    if (this.disposed || !folder) {
      this.pending.delete(key);
      return;
    }
    const generation = this.nextGeneration(key);
    try {
      const result = await this.read(folder);
      this.apply(key, folder, result, generation);
    } finally {
      // A newer git event re-armed the debounce: the switch window is still open.
      if (!this.timers.has(key)) {
        this.pending.delete(key);
      }
    }
  }

  private clearTimer(key: string): void {
    const timer = this.timers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(key);
    }
  }

  private removeFolder(key: string): void {
    this.clearTimer(key);
    this.disposeWatchers(key);
    this.pending.delete(key);
    this.cache.delete(key);
    this.generation.delete(key);
    this.folders.delete(key);
  }

  private disposeWatchers(key: string): void {
    for (const watcher of this.watchers.get(key) ?? []) {
      watcher.dispose();
    }
    this.watchers.delete(key);
    this.watcherKeys.delete(key);
  }

  /**
   * Watches the `.git` entry always, and the resolved `HEAD` when it is known
   * (a worktree's `HEAD` lives outside the folder). Watchers are only rebuilt when
   * the set of paths changes, so a re-resolution does not drop events.
   */
  private installWatchers(folder: vscode.WorkspaceFolder, gitDir: vscode.Uri | undefined): void {
    if (!this.watch || this.disposed) {
      return;
    }
    const key = folder.uri.toString();
    const patterns: { id: string; pattern: vscode.RelativePattern }[] = [
      { id: `.git@${key}`, pattern: new vscode.RelativePattern(folder.uri, '.git') },
    ];
    if (gitDir) {
      patterns.push({
        id: `HEAD@${gitDir.toString()}`,
        pattern: new vscode.RelativePattern(gitDir, 'HEAD'),
      });
    }
    const ids = patterns.map((entry) => entry.id);
    const existing = this.watcherKeys.get(key);
    if (
      existing &&
      existing.length === ids.length &&
      existing.every((value, index) => value === ids[index])
    ) {
      return;
    }

    this.disposeWatchers(key);
    const created = patterns.map((entry) => {
      const watcher = vscode.workspace.createFileSystemWatcher(entry.pattern);
      const handler = (): void => this.onGitEvent(key);
      watcher.onDidChange(handler);
      watcher.onDidCreate(handler);
      watcher.onDidDelete(handler);
      return watcher;
    });
    this.watchers.set(key, created);
    this.watcherKeys.set(key, ids);
  }
}
