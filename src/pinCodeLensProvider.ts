import * as vscode from 'vscode';
import type { Config } from './config';
import type { PinManager } from './pinManager';

export const PIN_LENS_TITLE = '$(pin) Pin line';
export const UNPIN_LENS_TITLE = '$(pinned) Unpin line';

interface LensState {
  readonly line: number;
  readonly pinned: boolean;
}

/**
 * Renders exactly one CodeLens above the active cursor line (visual layer §5).
 * The lens is a shortcut into `pinpoint.togglePin`; it never writes pin state itself.
 */
export class PinCodeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly lastState = new Map<string, LensState>();
  private disposed = false;

  readonly onDidChangeCodeLenses: vscode.Event<void> = this.emitter.event;

  constructor(private readonly deps: { pinManager: PinManager; config: Config }) {}

  /**
   * Invalidates the lens when the active line or its pinned state changed since the
   * last refresh. `force` is for editor switches and setting changes, where the lens
   * must move even though the line itself is unchanged.
   */
  refresh(force = false): void {
    if (this.disposed) {
      return;
    }
    const active = vscode.window.activeTextEditor;
    if (!active) {
      if (this.lastState.size > 0) {
        this.lastState.clear();
        this.emitter.fire();
      }
      return;
    }

    const uri = active.document.uri.toString();
    const line = active.selection.active.line;
    const pinned = this.isPinned(uri, line);
    const previous = this.lastState.get(uri);
    if (!force && previous && previous.line === line && previous.pinned === pinned) {
      return;
    }
    this.lastState.set(uri, { line, pinned });
    this.emitter.fire();
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!this.deps.config.showCodeLens) {
      return [];
    }
    const active = vscode.window.activeTextEditor;
    if (!active || active.document.uri.toString() !== document.uri.toString()) {
      return [];
    }
    return [this.lensFor(document, active.selection.active.line)];
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.lastState.clear();
    this.emitter.dispose();
  }

  private lensFor(document: vscode.TextDocument, line: number): vscode.CodeLens {
    const uri = document.uri.toString();
    const pinned = this.isPinned(uri, line);
    return new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
      title: pinned ? UNPIN_LENS_TITLE : PIN_LENS_TITLE,
      command: 'pinpoint.togglePin',
      arguments: [uri, line],
    });
  }

  /** Any pin at the line counts as pinned; toggling removes it whatever its status. */
  private isPinned(uri: string, line: number): boolean {
    return this.deps.pinManager.pinsForDocument(uri).some((pin) => pin.line === line);
  }
}
