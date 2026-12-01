import * as vscode from 'vscode';
import type { Logger } from './log';

export type DecorationStyle = 'full' | 'gutter' | 'none';

export interface Config {
  showCodeLens: boolean;
  decorationStyle: DecorationStyle;
  debounceMs: number;
  searchRadiusLines: number;
}

export const DEFAULT_CONFIG: Readonly<Config> = Object.freeze({
  showCodeLens: true,
  decorationStyle: 'full',
  debounceMs: 75,
  searchRadiusLines: 25,
});

export const DEBOUNCE_RANGE = { min: 0, max: 2000 } as const;
export const SEARCH_RADIUS_RANGE = { min: 0, max: 500 } as const;

const STYLES: readonly string[] = ['full', 'gutter', 'none'];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Applies defaults and clamping to raw setting values (settings §7).
 * `warn` is called once per problem; the caller decides how often to surface it.
 */
export function normalizeConfig(
  raw: Partial<Record<keyof Config, unknown>>,
  warn: (key: keyof Config, message: string) => void = () => {},
): Config {
  let showCodeLens = DEFAULT_CONFIG.showCodeLens;
  if (raw.showCodeLens === undefined) {
    // unset: keep default
  } else if (typeof raw.showCodeLens === 'boolean') {
    showCodeLens = raw.showCodeLens;
  } else {
    warn('showCodeLens', `not a boolean (${String(raw.showCodeLens)}); using true`);
  }

  let decorationStyle = DEFAULT_CONFIG.decorationStyle;
  if (raw.decorationStyle === undefined) {
    // unset: keep default
  } else if (typeof raw.decorationStyle === 'string' && STYLES.includes(raw.decorationStyle)) {
    decorationStyle = raw.decorationStyle as DecorationStyle;
  } else {
    warn('decorationStyle', `invalid value (${String(raw.decorationStyle)}); using "full"`);
  }

  return {
    showCodeLens,
    decorationStyle,
    debounceMs: numeric('debounceMs', raw.debounceMs, DEBOUNCE_RANGE, false, warn),
    searchRadiusLines: numeric('searchRadiusLines', raw.searchRadiusLines, SEARCH_RADIUS_RANGE, true, warn),
  };
}

function numeric(
  key: 'debounceMs' | 'searchRadiusLines',
  value: unknown,
  range: { min: number; max: number },
  integer: boolean,
  warn: (key: keyof Config, message: string) => void,
): number {
  const fallback = DEFAULT_CONFIG[key];
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || Number.isNaN(value)) {
    warn(key, `not a number (${String(value)}); using ${fallback}`);
    return fallback;
  }
  let result = clamp(value, range.min, range.max);
  if (integer) {
    result = Math.round(result);
  }
  if (result !== value) {
    warn(key, `${value} adjusted to ${result} (allowed ${range.min}–${range.max})`);
  }
  return result;
}

/**
 * Holds the typed settings. `value` is a stable object that is updated in place,
 * so modules can keep a reference to it and always see current values.
 */
export class ConfigStore implements vscode.Disposable {
  readonly value: Config = { ...DEFAULT_CONFIG };
  private readonly emitter = new vscode.EventEmitter<readonly (keyof Config)[]>();
  private readonly subscription: vscode.Disposable;
  private readonly warned = new Set<string>();

  /** Fires with the keys whose values changed after a re-read. */
  readonly onDidChange: vscode.Event<readonly (keyof Config)[]> = this.emitter.event;

  constructor(private readonly logger: Logger) {
    this.reload();
    this.subscription = vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('pinpoint')) {
        return;
      }
      try {
        const changed = this.reload();
        if (changed.length > 0) {
          this.emitter.fire(changed);
        }
      } catch (err) {
        this.logger.error('could not re-read PinPoint settings', err);
      }
    });
  }

  /** Re-reads all settings; returns the keys that changed. */
  reload(): (keyof Config)[] {
    const section = vscode.workspace.getConfiguration('pinpoint');
    const next = normalizeConfig(
      {
        showCodeLens: section.get<unknown>('showCodeLens'),
        decorationStyle: section.get<unknown>('decorationStyle'),
        debounceMs: section.get<unknown>('debounceMs'),
        searchRadiusLines: section.get<unknown>('searchRadiusLines'),
      },
      (key, message) => this.warnOnce(key, message),
    );
    const changed: (keyof Config)[] = [];
    for (const key of Object.keys(next) as (keyof Config)[]) {
      if (this.value[key] !== next[key]) {
        (this.value as unknown as Record<string, unknown>)[key] = next[key];
        changed.push(key);
      }
    }
    return changed;
  }

  /** `searchRadiusLines` is resource-scoped, so multi-root folders may differ. */
  searchRadiusFor(resource: vscode.Uri | undefined): number {
    const raw = vscode.workspace.getConfiguration('pinpoint', resource).get<unknown>('searchRadiusLines');
    return normalizeConfig({ searchRadiusLines: raw }, (key, message) =>
      this.warnOnce(key, message),
    ).searchRadiusLines;
  }

  dispose(): void {
    this.subscription.dispose();
    this.emitter.dispose();
  }

  private warnOnce(key: keyof Config, message: string): void {
    const id = `${key}:${message}`;
    if (this.warned.has(id)) {
      return;
    }
    this.warned.add(id);
    this.logger.warn(`setting pinpoint.${key}: ${message}`);
  }
}
