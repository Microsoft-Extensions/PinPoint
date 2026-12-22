import * as vscode from 'vscode';
import type { Config } from './config';
import type { Logger } from './log';
import { normalizePreview, type LineUpdate, type Pin } from './pinManager';

export type { LineUpdate } from './pinManager';

export interface ChangeInfo {
  sl: number;
  sc: number;
  el: number;
  ec: number;
  insertedLines: number;
  removedLines: number;
}

/** Net line change contributed by one edit. */
export function deltaOf(change: ChangeInfo): number {
  return change.insertedLines - change.removedLines;
}

function countNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      count++;
    }
  }
  return count;
}

/**
 * Converts a VS Code content change into the purely numeric form used by mapping.
 * Counts `'\n'` only; VS Code normalises `\r\n` in `TextDocument` (line-tracking §2).
 */
export function toChangeInfo(change: vscode.TextDocumentContentChangeEvent): ChangeInfo {
  const { start, end } = change.range;
  return {
    sl: start.line,
    sc: start.character,
    el: end.line,
    ec: end.character,
    insertedLines: countNewlines(change.text),
    removedLines: end.line - start.line,
  };
}

/** Ascending by start position. Does not mutate the input (line-tracking §2.1 rule 1). */
export function sortChanges(changes: readonly ChangeInfo[]): ChangeInfo[] {
  return [...changes].sort((a, b) => a.sl - b.sl || a.sc - b.sc);
}

/** True when two sorted ranges share any position, which means A1 was violated. */
export function rangesOverlap(changes: readonly ChangeInfo[]): boolean {
  const sorted = sortChanges(changes);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.sl < prev.el || (curr.sl === prev.el && curr.sc < prev.ec)) {
      return true;
    }
  }
  return false;
}

/** Sum of deltas from changes that end strictly above `line` (line-tracking §3.4). */
export function aboveDelta(line: number, changes: readonly ChangeInfo[]): number {
  let sum = 0;
  for (const change of changes) {
    if (change.el < line) {
      sum += deltaOf(change);
    }
  }
  return sum;
}

/**
 * The `covered` predicate (line-tracking §3.1): a pin is covered only when the removed
 * span deletes the pinned line's terminating newline.
 */
export function isCovered(line: number, change: ChangeInfo): boolean {
  const { sl, sc, el } = change;
  if (sl < line && line < el) {
    return true;
  }
  return sl === line && sc === 0 && el > sl;
}

/**
 * Maps a line contained in `change` (line-tracking §3.2). Only call when
 * `change.sl <= line <= change.el`; other lines shift by the plain delta instead.
 */
export function mapInside(line: number, change: ChangeInfo): { line: number; covered: boolean } {
  const { sl, sc, el } = change;
  if (line < sl) {
    return { line, covered: false };
  }
  if (line === sl) {
    if (sc === 0 && el > sl) {
      return { line: sl + change.insertedLines, covered: true };
    }
    return { line, covered: false };
  }
  if (line < el) {
    return { line: sl + change.insertedLines, covered: true };
  }
  // line === el: only the line's leading text was inside the span.
  // line > el cannot reach here, but the same arithmetic applies.
  return { line: line + deltaOf(change), covered: false };
}

/**
 * Maps every pin through a sorted batch (line-tracking §3.4). Pure: no reconciliation,
 * no preview refresh, no status change. The result is independent of delivery order.
 */
export function computeUpdates(
  pins: readonly Pin[],
  changes: readonly ChangeInfo[],
): LineUpdate[] {
  if (pins.length === 0 || changes.length === 0) {
    return [];
  }
  const sorted = sortChanges(changes);
  return pins.map((pin) => {
    const containing = sorted.find((c) => c.sl <= pin.line && pin.line <= c.el);
    if (containing) {
      const mapped = mapInside(pin.line, containing);
      const merged = containing.sl < pin.line && containing.el === pin.line;
      return {
        pinId: pin.id,
        line: Math.max(0, mapped.line + aboveDelta(pin.line, sorted)),
        covered: mapped.covered,
        contained: true,
        ...(merged ? { merged: true } : {}),
      };
    }
    return {
      pinId: pin.id,
      line: Math.max(0, pin.line + aboveDelta(pin.line, sorted)),
      covered: false,
      contained: false,
    };
  });
}

/** Random-access view of a document's lines, so reconciliation never materialises the text. */
export interface TextSource {
  readonly lineCount: number;
  lineText(line: number): string;
}

export function arraySource(lines: readonly string[]): TextSource {
  return { lineCount: lines.length, lineText: (line) => lines[line] ?? '' };
}

/**
 * Nearest matching line to `expected`, searching outward but preferring the lower line on a
 * tie; skips lines already claimed by another pin (line-tracking §5.1, LT-10).
 * An empty preview never matches, so a blanked pin stays orphaned rather than latching onto
 * the first blank line it sees.
 */
export function findNearestMatch(
  lines: readonly string[],
  preview: string,
  expected: number,
  radius: number,
  claimed: ReadonlySet<number>,
): number | undefined {
  return findNearestIn(arraySource(lines), preview, expected, radius, claimed);
}

/**
 * True when `lineText` is the line `preview` was taken from. A preview cut short with `…`
 * (`normalizePreview`, or the size budget's smaller cap) matches a line that truncates to it.
 */
export function previewMatches(lineText: string, preview: string): boolean {
  const flat = normalizePreview(lineText, Number.MAX_SAFE_INTEGER);
  if (flat === preview) {
    return true;
  }
  return preview.endsWith('…') && normalizePreview(lineText, preview.length) === preview;
}

export function findNearestIn(
  source: TextSource,
  preview: string,
  expected: number,
  radius: number,
  claimed: ReadonlySet<number>,
): number | undefined {
  if (preview === '' || source.lineCount === 0) {
    return undefined;
  }
  // Clamp the anchor so an out-of-range estimate still searches the document edge.
  const expectedLine = Math.min(Math.max(expected, 0), source.lineCount - 1);
  const low = Math.max(0, expectedLine - radius);
  const high = Math.min(source.lineCount - 1, expectedLine + radius);
  const candidates: number[] = [];
  for (let line = low; line <= high; line++) {
    if (!claimed.has(line) && previewMatches(source.lineText(line), preview)) {
      candidates.push(line);
    }
  }
  candidates.sort((a, b) => Math.abs(a - expectedLine) - Math.abs(b - expectedLine) || a - b);
  return candidates[0];
}

export interface ReconcileOptions {
  /** `pinpoint.searchRadiusLines` for this document. */
  radius: number;
  /** Skip drift correction entirely (line-tracking §9.3: large documents, huge profiles). */
  disableDrift?: boolean;
  /** When set, drift is only attempted for these mapped lines (§9.3: busy documents). */
  changedLines?: ReadonlySet<number>;
  /** Above this many pins in the document, drift is limited to `changedLines`. */
  driftLimit?: number;
}

export interface ReconcileResult {
  updates: LineUpdate[];
  /** True when drift correction was skipped for this batch, for logging. */
  driftSkipped: boolean;
}

export const DRIFT_LIMIT_PINS = 200;
export const DRIFT_LIMIT_DOCUMENT_LINES = 50_000;
export const PROFILE_DRIFT_LIMIT = 5_000;

/**
 * Three jobs in order (line-tracking §5): resolve candidates, retry orphans, then drift
 * correction. Pure over `source`; the only state it reads is the pins and their mapped updates.
 */
export function reconcile(
  pins: readonly Pin[],
  updates: readonly LineUpdate[],
  source: TextSource,
  options: ReconcileOptions,
): ReconcileResult {
  const result = new Map(updates.map((u) => [u.pinId, { ...u }]));
  const claimed = new Set<number>();
  const candidates: Pin[] = [];
  const orphans: Pin[] = [];
  const drifts: Pin[] = [];

  const updateOf = (pin: Pin): LineUpdate | undefined => result.get(pin.id);
  const textAt = (line: number): string =>
    line >= 0 && line < source.lineCount ? source.lineText(line) : '';

  for (const pin of pins) {
    const update = updateOf(pin);
    if (!update) {
      claimed.add(pin.line);
      continue;
    }
    if (pin.status === 'missing-file') {
      claimed.add(update.line);
      continue;
    }
    if (update.covered || update.merged) {
      // A merged line kept its content but may now share it with the line above (LT-03).
      candidates.push(pin);
      continue;
    }
    if (pin.status === 'orphaned') {
      orphans.push(pin);
      continue;
    }
    if (update.contained) {
      // §5.4: the user edited the pinned line; refresh the snapshot it is compared against.
      update.textPreview = normalizePreview(source.lineText(update.line));
      claimed.add(update.line);
      continue;
    }
    if (!previewMatches(textAt(update.line), pin.textPreview)) {
      drifts.push(pin);
      continue;
    }
    claimed.add(update.line);
  }

  const order = (a: Pin, b: Pin): number =>
    (updateOf(a)?.line ?? a.line) - (updateOf(b)?.line ?? b.line) || (a.id < b.id ? -1 : 1);

  candidates.sort(order);
  orphans.sort(order);
  drifts.sort(order);

  // Job 1: a covered pin is a candidate; its text may have moved rather than vanished.
  for (const pin of candidates) {
    const update = updateOf(pin);
    if (!update) {
      continue;
    }
    // §5.1: first match wins; an occupied match orphans the mover (LT-12).
    const target = findNearestIn(source, pin.textPreview, update.line, options.radius, new Set());
    if (target === undefined || claimed.has(target)) {
      update.status = 'orphaned';
      continue;
    }
    update.status = 'active';
    update.line = target;
    claimed.add(target);
  }

  // Job 2: retry orphans so undo and paste-back restore them.
  for (const pin of orphans) {
    const update = updateOf(pin);
    if (!update) {
      continue;
    }
    // §5.1: first match wins; an occupied match orphans the mover (LT-12).
    const target = findNearestIn(source, pin.textPreview, update.line, options.radius, new Set());
    if (target === undefined || claimed.has(target)) {
      update.status = 'orphaned';
      continue;
    }
    update.status = 'active';
    update.line = target;
    claimed.add(target);
  }

  // Job 3: drift correction may reposition a pin, never destroy it.
  const driftDisabled = options.disableDrift === true;
  const driftLimited = !driftDisabled && options.driftLimit !== undefined && pins.length > options.driftLimit;
  const driftSkipped = driftDisabled || (driftLimited && options.changedLines === undefined);
  if (!driftSkipped) {
    for (const pin of drifts) {
      const update = updateOf(pin);
      if (!update || (driftLimited && !options.changedLines?.has(update.line))) {
        continue;
      }
      const target = findNearestIn(source, pin.textPreview, update.line, options.radius, new Set());
      if (target !== undefined && !claimed.has(target) && target !== update.line) {
        update.line = target;
        claimed.add(target);
      }
      // No match: stay active where the mapping put it.
    }
  }

  return { updates: updates.map((u) => result.get(u.pinId) ?? u), driftSkipped };
}

/** The slice of `PinManager` this module needs; keeps the tracker testable without a registry. */
export interface PinSource {
  pinsForDocument(uri: string): readonly Pin[];
  applyUpdates(uri: string, updates: readonly LineUpdate[]): void;
}

export interface BatchInput {
  uri: string;
  version: number;
  changes: readonly vscode.TextDocumentContentChangeEvent[];
  source: TextSource;
}

export interface LineTrackerDeps {
  pinManager: PinSource;
  config: Config;
  logger: Logger;
  /** Resource-scoped `searchRadiusLines`; defaults to `config.searchRadiusLines`. */
  radiusFor?: (uri: string) => number;
  /**
   * True while a `git checkout` is rewriting this document's branch (branch isolation §6).
   * Such reloads emit `contentChanges` that must not shift the outgoing branch's pins.
   */
  isBranchPending?: (uri: string) => boolean;
}

/**
 * Turns document-change events into `LineUpdate` batches (line-tracking §9).
 * One `applyUpdates` call per accepted batch, whatever the batch contains.
 */
export class LineTracker implements vscode.Disposable {
  private readonly pinManager: PinSource;
  private readonly config: Config;
  private readonly logger: Logger;
  private readonly radiusFor: (uri: string) => number;
  private readonly isBranchPending: (uri: string) => boolean;
  private readonly lastProcessedVersion = new Map<string, number>();
  private readonly subscriptions: vscode.Disposable[];
  private slowPathCount = 0;
  private driftNoticeLogged = false;

  constructor(deps: LineTrackerDeps) {
    this.pinManager = deps.pinManager;
    this.config = deps.config;
    this.logger = deps.logger;
    this.radiusFor = deps.radiusFor ?? (() => this.config.searchRadiusLines);
    this.isBranchPending = deps.isBranchPending ?? (() => false);
    this.subscriptions = [
      vscode.workspace.onDidChangeTextDocument((event) => this.handle(event)),
      // A reopened document is a new model whose version restarts at 1 (LT-15).
      vscode.workspace.onDidOpenTextDocument((doc) => this.forget(doc.uri.toString())),
      vscode.workspace.onDidCloseTextDocument((doc) => this.forget(doc.uri.toString())),
    ];
  }

  /** Drops the version guard for `uri`, so the next model's first batch is accepted. */
  forget(uri: string): void {
    this.lastProcessedVersion.delete(uri);
  }

  handle(event: vscode.TextDocumentChangeEvent): void {
    try {
      const uri = event.document.uri.toString();
      if (event.contentChanges.length > 0 && this.isBranchPending(uri)) {
        // The incoming branch's bucket is reconciled after the switch; applying these
        // deltas to the outgoing branch's pins would shift the wrong profile (§6).
        this.lastProcessedVersion.set(uri, event.document.version);
        return;
      }
      this.applyBatch({
        uri,
        version: event.document.version,
        changes: event.contentChanges,
        source: {
          lineCount: event.document.lineCount,
          lineText: (line) => event.document.lineAt(line).text,
        },
      });
    } catch (err) {
      // Abandon this batch; the next one starts from the real document text (§7).
      this.logger.error(
        `lineTracker: batch failed for ${event.document.uri.toString()} (v${String(event.document.version)}, ` +
          `${String(event.contentChanges.length)} change(s))`,
        err,
      );
    }
  }

  /** Returns true when the batch was accepted and applied. Exposed for tests. */
  applyBatch(input: BatchInput): boolean {
    const { uri, version, changes: rawChanges, source } = input;
    if (rawChanges.length === 0) {
      return false;
    }
    const last = this.lastProcessedVersion.get(uri) ?? -1;
    if (version <= last) {
      return false; // LT-13: duplicate or stale delivery.
    }
    this.lastProcessedVersion.set(uri, version);

    const pins = this.pinManager.pinsForDocument(uri);
    if (pins.length === 0) {
      return false;
    }

    const changes = sortChanges(rawChanges.map(toChangeInfo));
    if (rangesOverlap(changes)) {
      this.slowPath(uri, pins, source);
      return true;
    }

    const updates = computeUpdates(pins, changes);
    const result = reconcile(pins, updates, source, {
      radius: this.radiusFor(uri),
      disableDrift: source.lineCount > DRIFT_LIMIT_DOCUMENT_LINES || pins.length > PROFILE_DRIFT_LIMIT,
      driftLimit: DRIFT_LIMIT_PINS,
      changedLines: touchedLines(changes, source.lineCount),
    });
    if (result.driftSkipped && !this.driftNoticeLogged) {
      this.driftNoticeLogged = true;
      this.logger.info(
        `lineTracker: drift correction disabled for ${uri} ` +
          `(${String(source.lineCount)} lines, ${String(pins.length)} pins)`,
      );
    }
    this.pinManager.applyUpdates(uri, result.updates);
    return true;
  }

  /**
   * Reconciles a document's pins against its current text without an edit batch.
   * Used after a branch switch or a file rename, when the stored lines describe a
   * profile the document was not showing (branch isolation §6, P4-05/P4-06).
   *
   * Each non-missing pin is re-anchored from `textPreview` (exact line first, then the
   * search radius) and becomes `active` or `orphaned`. Returns true when an
   * `applyUpdates` call was made.
   */
  reconcileDocument(uri: string, source: TextSource): boolean {
    const pins = this.pinManager.pinsForDocument(uri);
    if (pins.length === 0) {
      return false;
    }
    const updates = searchDocument(pins, source, this.radiusFor(uri));
    this.pinManager.applyUpdates(uri, updates);
    return true;
  }

  /** §9.2: A1 was violated, so no arithmetic. Search the whole document instead. */
  private slowPath(uri: string, pins: readonly Pin[], source: TextSource): void {
    this.slowPathCount++;
    this.logger.warn(
      `lineTracker: overlapping ranges in ${uri}; whole-document search (${String(this.slowPathCount)} this session)` +
        (this.slowPathCount > 1 ? ' — this is a bug, please report it' : ''),
    );
    const updates = searchDocument(pins, source, source.lineCount);
    this.pinManager.applyUpdates(uri, updates);
  }

  dispose(): void {
    this.subscriptions.forEach((s) => s.dispose());
    this.lastProcessedVersion.clear();
  }
}

/**
 * Re-anchors every pin from its `textPreview`: the current line wins when it still
 * matches, otherwise the nearest match within `radius` is used. Used when there is no
 * delta to apply — a branch switch, a rename, or an A1 violation.
 */
export function searchDocument(
  pins: readonly Pin[],
  source: TextSource,
  radius: number,
): LineUpdate[] {
  const claimed = new Set<number>();
  const updates = [...pins]
    .sort((a, b) => a.line - b.line || (a.id < b.id ? -1 : 1))
    .map((pin) => {
      if (pin.status === 'missing-file') {
        return { pinId: pin.id, line: pin.line, covered: false, contained: false };
      }
      const exact =
        pin.line >= 0 &&
        pin.line < source.lineCount &&
        previewMatches(source.lineText(pin.line), pin.textPreview) &&
        !claimed.has(pin.line);
      const target = exact
        ? pin.line
        : findNearestIn(source, pin.textPreview, pin.line, radius, claimed);
      if (target === undefined || claimed.has(target)) {
        return { pinId: pin.id, line: pin.line, covered: false, contained: false, status: 'orphaned' as const };
      }
      claimed.add(target);
      return { pinId: pin.id, line: target, covered: false, contained: false, status: 'active' as const };
    });
  return updates;
}

/** Lines whose text an edit could have changed, in post-batch coordinates (§9.3). */
function touchedLines(changes: readonly ChangeInfo[], lineCount: number): Set<number> {
  const touched = new Set<number>();
  for (const change of changes) {
    const end = Math.min(change.sl + change.insertedLines, lineCount - 1);
    for (let line = change.sl; line <= end; line++) {
      touched.add(line);
    }
  }
  return touched;
}
