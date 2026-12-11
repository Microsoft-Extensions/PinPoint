import * as vscode from 'vscode';
import type { Config } from './config';
import { guard, type Logger } from './log';
import type { Pin, PinChangeEvent, PinManager, PinStatus } from './pinManager';
import { RenderMetrics } from './renderMetrics';
import type { RenderScheduler } from './renderScheduler';

const STATUS_TEXT: Record<PinStatus, string> = {
  active: 'Pinned',
  orphaned: 'Orphaned',
  'missing-file': 'File missing',
};

export interface PlannedDecoration {
  readonly pin: Pin;
  readonly line: number;
}

export interface PlannedNote extends PlannedDecoration {
  readonly text: string;
}

export interface DecorationPlan {
  readonly active: PlannedDecoration[];
  readonly orphaned: PlannedDecoration[];
  readonly highlights: PlannedDecoration[];
  readonly notes: PlannedNote[];
}

/**
 * Resolves a bundled asset through `extensionUri` so the URI keeps the host's scheme
 * on remote and virtual workspaces (visual layer §2, UI-09).
 */
export function mediaUri(extensionUri: vscode.Uri, file: string): vscode.Uri {
  return vscode.Uri.joinPath(extensionUri, 'media', file);
}

/**
 * Renders pins into the ranges each decoration type should receive
 * (visual layer §2.1). Pure: callers pass the pin snapshot and document line count.
 * Lines are clamped because an orphaned pin may sit beyond the current document.
 */
export function buildDecorationPlan(
  pins: readonly Pin[],
  lineCount: number,
  style: Config['decorationStyle'],
): DecorationPlan {
  const plan: {
    active: PlannedDecoration[];
    orphaned: PlannedDecoration[];
    highlights: PlannedDecoration[];
    notes: PlannedNote[];
  } = { active: [], orphaned: [], highlights: [], notes: [] };
  if (style === 'none') {
    return plan;
  }

  const maxLine = Math.max(0, lineCount - 1);
  for (const pin of pins) {
    const line = Math.min(Math.max(0, pin.line), maxLine);
    const item: PlannedDecoration = { pin, line };
    if (pin.status === 'active') {
      plan.active.push(item);
      if (style === 'full') {
        plan.highlights.push(item);
        if (pin.note !== undefined && pin.note !== '') {
          plan.notes.push({ ...item, text: `  ${pin.note}` });
        }
      }
      continue;
    }

    // Orphaned and missing-file pins get the amber, cut icon and never a line highlight:
    // the pin no longer marks live code.
    plan.orphaned.push(item);
    if (style === 'full' && pin.status === 'orphaned' && pin.note !== undefined && pin.note !== '') {
      plan.notes.push({ ...item, text: pin.note });
    }
  }
  return plan;
}

/**
 * Decides where the hollow active-line hint goes (visual layer §4). The hint belongs on
 * the cursor line only when that line carries no pin and the style is not `none`.
 * Lines are clamped for the same reason as `buildDecorationPlan`.
 */
export function activeHintLine(
  pins: readonly Pin[],
  cursorLine: number,
  lineCount: number,
  style: Config['decorationStyle'],
): number | undefined {
  if (style === 'none') {
    return undefined;
  }
  const maxLine = Math.max(0, lineCount - 1);
  const line = Math.min(Math.max(0, cursorLine), maxLine);
  const occupied = pins.some((pin) => Math.min(Math.max(0, pin.line), maxLine) === line);
  return occupied ? undefined : line;
}

/**
 * Builds the hover for the active-line hint: a trusted command link into
 * `pinpoint.togglePin` (visual layer §4). Only a command PinPoint registers and a
 * URI/line pair are embedded, so `isTrusted` is safe here.
 */
export function pinCommandLink(documentUri: string, line: number): vscode.MarkdownString {
  const args = encodeURIComponent(JSON.stringify([documentUri, line]));
  const md = new vscode.MarkdownString(`[$(pin) Pin this line](command:pinpoint.togglePin?${args})`);
  md.isTrusted = true;
  md.supportThemeIcons = true;
  md.supportHtml = false;
  return md;
}

/** Hover for a decorated line. User text is escaped and never treated as a command link. */
export function pinHover(pin: Pin): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.appendMarkdown(`**${STATUS_TEXT[pin.status]}** — line ${pin.line + 1}`);
  if (pin.textPreview !== '') {
    md.appendMarkdown('\n\n');
    md.appendText(pin.textPreview);
  }
  if (pin.note !== undefined && pin.note !== '') {
    md.appendMarkdown('\n\n_Note:_ ');
    md.appendText(pin.note);
  }
  md.isTrusted = false;
  md.supportHtml = false;
  return md;
}

interface DecorationTypes {
  readonly gutterActive: vscode.TextEditorDecorationType;
  readonly gutterOrphaned: vscode.TextEditorDecorationType;
  readonly lineHighlight: vscode.TextEditorDecorationType;
  readonly noteSuffix: vscode.TextEditorDecorationType;
  readonly activeHint: vscode.TextEditorDecorationType;
}

/**
 * Owns PinPoint's editor decorations. The five types are created once and reused;
 * rendering reads `PinManager` and `Config` and never mutates either (internal API §6).
 */
export class DecorationController implements vscode.Disposable {
  private readonly subscriptions: vscode.Disposable[];
  private readonly metrics: RenderMetrics;
  private types: DecorationTypes;
  private lastActiveUri: string | undefined;
  private disposed = false;

  constructor(
    private readonly deps: {
      context: vscode.ExtensionContext;
      pinManager: PinManager;
      config: Config;
      scheduler: RenderScheduler;
      logger: Logger;
    },
  ) {
    this.metrics = new RenderMetrics({ logger: deps.logger });
    this.types = this.createTypes();
    this.subscriptions = [
      deps.pinManager.onDidChangePins(
        guard('decorations.pinChange', deps.logger, (event) =>
          this.onPinsChanged(event as PinChangeEvent),
        ),
      ),
      vscode.window.onDidChangeActiveTextEditor(
        guard('decorations.activeEditor', deps.logger, (editor) =>
          this.onActiveEditorChanged(editor as vscode.TextEditor | undefined),
        ),
      ),
      vscode.window.onDidChangeVisibleTextEditors(
        guard('decorations.visibleEditors', deps.logger, () => this.refreshAll()),
      ),
      vscode.window.onDidChangeTextEditorSelection(
        guard('decorations.selection', deps.logger, (event) =>
          this.refresh(
            (event as vscode.TextEditorSelectionChangeEvent).textEditor.document.uri.toString(),
          ),
        ),
      ),
      vscode.workspace.onDidChangeTextDocument(
        guard('decorations.documentChange', deps.logger, (event) =>
          this.refresh((event as vscode.TextDocumentChangeEvent).document.uri.toString()),
        ),
      ),
    ];
    this.refreshAll();
  }

  /** Schedules a render for that document if an editor shows it; no-op otherwise. */
  refresh(uri: string): void {
    if (this.disposed) {
      return;
    }
    const visible = vscode.window.visibleTextEditors.some(
      (editor) => editor.document.uri.toString() === uri,
    );
    if (!visible) {
      return;
    }
    this.deps.scheduler.scheduleDecoration(uri, () => this.renderUri(uri));
  }

  /** Schedules renders for every visible editor. */
  refreshAll(): void {
    if (this.disposed) {
      return;
    }
    const uris = new Set(
      vscode.window.visibleTextEditors.map((editor) => editor.document.uri.toString()),
    );
    for (const uri of uris) {
      this.refresh(uri);
    }
  }

  /** Rebuilds the five types after a decoration-style change, then redraws immediately. */
  recreateTypes(): void {
    if (this.disposed) {
      return;
    }
    const previous = this.types;
    this.types = this.createTypes();
    for (const type of Object.values(previous)) {
      type.dispose();
    }
    // Disposing a type removes its decorations in the same turn; redraw on the new
    // types immediately so switching styles does not wait for a debounce window.
    for (const editor of vscode.window.visibleTextEditors) {
      this.render(editor);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    for (const type of Object.values(this.types)) {
      type.dispose();
    }
  }

  private onPinsChanged(event: PinChangeEvent): void {
    // A bulk change replaces the visible pin set, so every editor is invalidated.
    if (event.reason === 'bulk') {
      this.refreshAll();
      return;
    }
    for (const uri of event.uris) {
      this.refresh(uri);
    }
  }

  private onActiveEditorChanged(editor: vscode.TextEditor | undefined): void {
    if (this.lastActiveUri !== undefined) {
      this.refresh(this.lastActiveUri);
    }
    this.lastActiveUri = editor?.document.uri.toString();
    if (this.lastActiveUri !== undefined) {
      this.refresh(this.lastActiveUri);
    }
  }

  private renderUri(uri: string): void {
    if (this.disposed) {
      return;
    }
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.toString() === uri) {
        this.render(editor);
      }
    }
  }

  private render(editor: vscode.TextEditor): void {
    const started = performance.now();
    try {
      const uri = editor.document.uri.toString();
      const pins = this.deps.pinManager.pinsForDocument(uri);
      const plan = buildDecorationPlan(
        pins,
        editor.document.lineCount,
        this.deps.config.decorationStyle,
      );
      // One hover per pin, shared by every range that pin contributes.
      const hovers = new Map<string, vscode.MarkdownString>();
      const hoverFor = (item: PlannedDecoration): vscode.MarkdownString => {
        let hover = hovers.get(item.pin.id);
        if (!hover) {
          hover = pinHover(item.pin);
          hovers.set(item.pin.id, hover);
        }
        return hover;
      };
      editor.setDecorations(
        this.types.gutterActive,
        plan.active.map((item) => this.rangeOption(item, hoverFor(item))),
      );
      editor.setDecorations(
        this.types.gutterOrphaned,
        plan.orphaned.map((item) => this.rangeOption(item, hoverFor(item))),
      );
      editor.setDecorations(
        this.types.lineHighlight,
        plan.highlights.map((item) => this.rangeOption(item, hoverFor(item))),
      );
      editor.setDecorations(
        this.types.noteSuffix,
        plan.notes.map((item) => this.noteOption(item, editor.document.lineAt(item.line).range.end, hoverFor(item))),
      );
      // The hollow active-line hint sits on the cursor line when that line has no pin;
      // only the active editor shows one (visual layer §4).
      editor.setDecorations(this.types.activeHint, this.activeHintOptions(editor, uri, pins));
    } catch (err) {
      this.deps.logger.error(
        `decoration render failed for ${editor.document.uri.toString()}`,
        err,
      );
    } finally {
      this.metrics.record(performance.now() - started);
    }
  }

  private activeHintOptions(
    editor: vscode.TextEditor,
    uri: string,
    pins: readonly Pin[],
  ): vscode.DecorationOptions[] {
    const active = vscode.window.activeTextEditor;
    if (!active || active.document.uri.toString() !== uri) {
      return [];
    }
    const line = activeHintLine(
      pins,
      active.selection.active.line,
      editor.document.lineCount,
      this.deps.config.decorationStyle,
    );
    if (line === undefined) {
      return [];
    }
    return [
      {
        range: new vscode.Range(line, 0, line, 0),
        hoverMessage: pinCommandLink(uri, line),
      },
    ];
  }

  private rangeOption(
    item: PlannedDecoration,
    hover: vscode.MarkdownString,
  ): vscode.DecorationOptions {
    return {
      range: new vscode.Range(item.line, 0, item.line, 0),
      hoverMessage: hover,
    };
  }

  /** `after` text renders at the range end, so the range sits at the end of the line. */
  private noteOption(
    item: PlannedNote,
    lineEnd: vscode.Position,
    hover: vscode.MarkdownString,
  ): vscode.DecorationOptions {
    return {
      range: new vscode.Range(lineEnd, lineEnd),
      renderOptions: {
        after: { contentText: item.text, fontStyle: 'italic' },
      },
      hoverMessage: hover,
    };
  }

  private createTypes(): DecorationTypes {
    const media = (file: string): vscode.Uri =>
      mediaUri(this.deps.context.extensionUri, file);
    return {
      gutterActive: vscode.window.createTextEditorDecorationType({
        gutterIconPath: media('pin-solid.svg'),
        light: { gutterIconPath: media('pin-solid-light.svg') },
        gutterIconSize: 'contain',
        rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
      }),
      gutterOrphaned: vscode.window.createTextEditorDecorationType({
        gutterIconPath: media('pin-orphaned.svg'),
        light: { gutterIconPath: media('pin-orphaned-light.svg') },
        gutterIconSize: 'contain',
        rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
      }),
      lineHighlight: vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        backgroundColor: new vscode.ThemeColor('editor.selectionHighlightBackground'),
        overviewRulerColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
        overviewRulerLane: vscode.OverviewRulerLane.Center,
        rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
      }),
      noteSuffix: vscode.window.createTextEditorDecorationType({
        rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
        after: {
          margin: '0 0 0 1em',
          fontStyle: 'italic',
          color: new vscode.ThemeColor('editorCodeLens.foreground'),
        },
      }),
      activeHint: vscode.window.createTextEditorDecorationType({
        gutterIconPath: media('pin-outline.svg'),
        light: { gutterIconPath: media('pin-outline-light.svg') },
        gutterIconSize: 'contain',
        rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
      }),
    };
  }
}
