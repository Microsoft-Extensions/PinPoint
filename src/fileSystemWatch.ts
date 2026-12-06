import * as vscode from 'vscode';
import { guard, type Logger } from './log';
import type { PinManager } from './pinManager';
import type { UriRename } from './uriUtils';

export interface FileSystemDeps {
  pinManager: PinManager;
  logger: Logger;
  /** Re-anchors a document's pins against its current text (branch switch / rename). */
  reconcile: (document: vscode.TextDocument) => void;
}

/**
 * Keeps pins attached to their files as paths change (P4-05, P4-06).
 *
 * Renames rewrite `uri` and `relativePath` across every bucket of every folder,
 * including directory renames and case-only renames. Deletes mark pins
 * `missing-file` and keep the record; a file that reappears is reconciled back to
 * `active`/`orphaned` rather than staying stuck as missing.
 */
export class FileSystemWatch implements vscode.Disposable {
  private readonly subscriptions: vscode.Disposable[];
  private disposed = false;

  constructor(private readonly deps: FileSystemDeps) {
    this.subscriptions = [
      vscode.workspace.onDidRenameFiles(
        guard('fs.rename', deps.logger, (event) => this.onRenamed(event as vscode.FileRenameEvent)),
      ),
      vscode.workspace.onDidDeleteFiles(
        guard('fs.delete', deps.logger, (event) => this.onDeleted(event as vscode.FileDeleteEvent)),
      ),
      vscode.workspace.onDidCreateFiles(
        guard('fs.create', deps.logger, (event) => this.onCreated(event as vscode.FileCreateEvent)),
      ),
    ];
  }

  /** Applies the rewrites and re-renders the affected documents (also used by tests). */
  applyRenames(renames: readonly UriRename[]): void {
    const affected = this.deps.pinManager.applyRenames(renames);
    if (affected.length > 0) {
      this.reconcileOpenDocuments(affected);
    }
  }

  private onRenamed(event: vscode.FileRenameEvent): void {
    const renames: UriRename[] = event.files.map((file) => ({
      from: file.oldUri.toString(),
      to: file.newUri.toString(),
    }));
    this.applyRenames(renames);
  }

  private onDeleted(event: vscode.FileDeleteEvent): void {
    const paths = event.files.map((uri) => uri.toString());
    this.deps.pinManager.markMissing(paths);
  }

  private onCreated(event: vscode.FileCreateEvent): void {
    const created = event.files.map((uri) => uri.toString());
    // A file re-appearing after a delete (restore, undo, checkout) returns its pins
    // to a real status through reconciliation rather than staying `missing-file`.
    const exists = (uri: string): boolean =>
      created.some((path) => uri === path) || vscode.workspace.textDocuments.some((d) => d.uri.toString() === uri);
    this.deps.pinManager.clearMissing(created, exists);
    this.reconcileOpenDocuments(created);
  }

  /** Reconciles any open document in `uris` against its live text. */
  reconcileOpenDocuments(uris: readonly string[]): void {
    const wanted = new Set(uris);
    for (const document of vscode.workspace.textDocuments) {
      if (!wanted.has(document.uri.toString())) {
        continue;
      }
      try {
        // The reconcile applies a pin batch, which already emits a pin change and
        // drives the tree/decorations; no extra scheduler call is needed.
        this.deps.reconcile(document);
      } catch (err) {
        this.deps.logger.error(`could not reconcile ${document.uri.toString()} after a file change`, err);
      }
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
  }
}
