import type * as vscode from 'vscode';
import type { Config } from './config';
import type { Logger } from './log';

/** Fixed tree lane delay; pin changes are coalesced into one refresh (visual layer §6). */
export const TREE_LANE_DELAY_MS = 200;

type Timer = ReturnType<typeof setTimeout>;

/**
 * Owns the three render lanes so editor, tree and CodeLens updates cannot stampede
 * the host. Callbacks are isolated: a throw is logged and dropped (internal API §5).
 */
export class RenderScheduler implements vscode.Disposable {
  private readonly decorationTimers = new Map<string, Timer>();
  private readonly decorationRenders = new Map<string, () => void>();
  private treeTimer: Timer | undefined;
  private treeRefresh: (() => void) | undefined;
  private codeLensRefreshes: (() => void)[] = [];
  private codeLensScheduled = false;
  private disposed = false;

  constructor(private readonly deps: { config: Config; logger: Logger }) {}

  /** Restarts the per-URI decoration timer; a later call replaces the pending render. */
  scheduleDecoration(uri: string, render: () => void): void {
    if (this.disposed) {
      return;
    }
    const existing = this.decorationTimers.get(uri);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    this.decorationRenders.set(uri, render);
    const delay = Math.max(0, this.deps.config.debounceMs);
    const timer = setTimeout(() => {
      this.decorationTimers.delete(uri);
      const callback = this.decorationRenders.get(uri);
      this.decorationRenders.delete(uri);
      if (callback) {
        this.run(`decoration ${uri}`, callback);
      }
    }, delay);
    this.decorationTimers.set(uri, timer);
  }

  /** Coalesces tree refreshes into one timer. A second call is ignored, not queued. */
  scheduleTree(refresh: () => void): void {
    if (this.disposed || this.treeTimer !== undefined) {
      return;
    }
    this.treeRefresh = refresh;
    this.treeTimer = setTimeout(() => {
      this.treeTimer = undefined;
      const callback = this.treeRefresh;
      this.treeRefresh = undefined;
      if (callback) {
        this.run('tree', callback);
      }
    }, TREE_LANE_DELAY_MS);
  }

  /** Coalesces CodeLens invalidations into one microtask. */
  scheduleCodeLens(refresh: () => void): void {
    if (this.disposed) {
      return;
    }
    this.codeLensRefreshes.push(refresh);
    if (this.codeLensScheduled) {
      return;
    }
    this.codeLensScheduled = true;
    queueMicrotask(() => {
      this.codeLensScheduled = false;
      if (this.disposed) {
        this.codeLensRefreshes = [];
        return;
      }
      const callbacks = this.codeLensRefreshes;
      this.codeLensRefreshes = [];
      for (const callback of callbacks) {
        this.run('codeLens', callback);
      }
    });
  }

  /** Runs everything pending immediately; used by `deactivate()` before disposal. */
  flushNow(): void {
    for (const timer of this.decorationTimers.values()) {
      clearTimeout(timer);
    }
    const decorations = [...this.decorationRenders.values()];
    this.decorationTimers.clear();
    this.decorationRenders.clear();
    for (const callback of decorations) {
      this.run('decoration', callback);
    }

    if (this.treeTimer !== undefined) {
      clearTimeout(this.treeTimer);
    }
    const tree = this.treeRefresh;
    this.treeTimer = undefined;
    this.treeRefresh = undefined;
    if (tree) {
      this.run('tree', tree);
    }

    const lenses = this.codeLensRefreshes;
    this.codeLensRefreshes = [];
    this.codeLensScheduled = false;
    for (const callback of lenses) {
      this.run('codeLens', callback);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.decorationTimers.values()) {
      clearTimeout(timer);
    }
    if (this.treeTimer !== undefined) {
      clearTimeout(this.treeTimer);
    }
    this.decorationTimers.clear();
    this.decorationRenders.clear();
    this.treeTimer = undefined;
    this.treeRefresh = undefined;
    this.codeLensRefreshes = [];
    this.codeLensScheduled = false;
  }

  private run(label: string, callback: () => void): void {
    try {
      callback();
    } catch (err) {
      this.deps.logger.error(`${label} render failed`, err);
    }
  }
}
