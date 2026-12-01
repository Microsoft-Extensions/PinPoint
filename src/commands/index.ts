import * as vscode from 'vscode';
import { guard, type Logger } from '../log';
import type { Pin, PinManager, Result } from '../pinManager';

export const READ_ONLY_MESSAGE =
  'PinPoint is read-only because its stored data was written by a newer version.';
export const UNTITLED_MESSAGE = 'PinPoint cannot pin an unsaved file. Save it first.';
export const OUTSIDE_WORKSPACE_MESSAGE = 'PinPoint can only pin files inside the current workspace.';
export const STALE_PIN_MESSAGE = 'That pin no longer exists.';
export const QUICK_PICK_PLACEHOLDER = 'Jump to a pin';

export interface CommandDeps {
  pinManager: PinManager;
  logger: Logger;
}

export type ToggleArgs =
  | { kind: 'default' }
  | { kind: 'explicit'; uri: string; line: number }
  | { kind: 'invalid'; log: string };

/** Parses the optional `[uri, line]` arguments the CodeLens and hover pass (commands §2). */
export function parseToggleArgs(uriArg?: unknown, lineArg?: unknown): ToggleArgs {
  if (uriArg === undefined && lineArg === undefined) {
    return { kind: 'default' };
  }
  if (typeof uriArg !== 'string' || uriArg === '') {
    return { kind: 'invalid', log: `togglePin: uri argument is not a string (${String(uriArg)})` };
  }
  if (typeof lineArg !== 'number' || !Number.isInteger(lineArg) || lineArg < 0) {
    return { kind: 'invalid', log: `togglePin: line argument is not a non-negative integer (${String(lineArg)})` };
  }
  return { kind: 'explicit', uri: uriArg, line: lineArg };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export interface Notification {
  severity: 'warning' | 'error' | 'info';
  message: string;
}

/** Maps a refused `PinManager` mutation to the catalogue text (commands §9). */
export function refusalNotification(
  reason: (Result<unknown> & { ok: false })['reason'],
  stateSizeBytes: number,
): Notification | undefined {
  switch (reason) {
    case 'read-only':
      return { severity: 'warning', message: READ_ONLY_MESSAGE };
    case 'budget':
      return {
        severity: 'error',
        message: `PinPoint storage is ${formatBytes(stateSizeBytes)} (limit 512 KiB). Remove unused pins to continue.`,
      };
    case 'untitled':
      return { severity: 'warning', message: UNTITLED_MESSAGE };
    case 'outside-workspace':
      return { severity: 'warning', message: OUTSIDE_WORKSPACE_MESSAGE };
    default:
      // 'invalid' and 'not-found' came from PinPoint's own arguments: log only, never notify.
      return undefined;
  }
}

export function showNotification(notification: Notification): void {
  if (notification.severity === 'error') {
    void vscode.window.showErrorMessage(notification.message);
  } else if (notification.severity === 'warning') {
    void vscode.window.showWarningMessage(notification.message);
  } else {
    void vscode.window.showInformationMessage(notification.message);
  }
}

/** All pins in the active profile, across every workspace folder, in tree order. */
export function profilePins(pinManager: PinManager): Pin[] {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return folders
    .flatMap((folder) => [...pinManager.pinsForFolder(folder.uri.toString())])
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath) || a.line - b.line);
}

export function activeBranches(pinManager: PinManager): string[] {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return [...new Set(folders.map((f) => pinManager.getActiveBranch(f.uri.toString())))];
}

export function emptyProfileMessage(branches: readonly string[]): string {
  return `No pins in ${branches.length > 0 ? branches.join(', ') : 'default'}.`;
}

export interface PinPick extends vscode.QuickPickItem {
  pin: Pin;
}

export function toQuickPickItem(pin: Pin): PinPick {
  return {
    label: pin.relativePath,
    description: `line ${pin.line + 1}`,
    detail: pin.note === undefined ? pin.textPreview : `${pin.textPreview}\n${pin.note}`,
    pin,
  };
}

export function registerCommands(deps: CommandDeps): vscode.Disposable[] {
  const { logger } = deps;
  const run =
    (id: string, fn: (...args: unknown[]) => Promise<void>) =>
    async (...args: unknown[]): Promise<void> => {
      try {
        await fn(...args);
      } catch (err) {
        logger.error(`command ${id} failed`, err);
      }
    };
  return [
    vscode.commands.registerCommand('pinpoint.togglePin', run('pinpoint.togglePin', (a, b) => togglePin(deps, a, b))),
    vscode.commands.registerCommand('pinpoint.jumpTo', run('pinpoint.jumpTo', (a) => jumpTo(deps, a))),
    registerContextKeys(deps),
  ];
}

export async function togglePin(deps: CommandDeps, uriArg?: unknown, lineArg?: unknown): Promise<void> {
  const { pinManager, logger } = deps;
  const parsed = parseToggleArgs(uriArg, lineArg);
  if (parsed.kind === 'invalid') {
    logger.error(parsed.log);
    return;
  }

  let uri: string;
  let line: number;
  let document: vscode.TextDocument;
  if (parsed.kind === 'default') {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return; // No editor: nothing to toggle, and no message worth showing.
    }
    document = editor.document;
    uri = document.uri.toString();
    line = editor.selection.active.line;
  } else {
    uri = parsed.uri;
    line = parsed.line;
    const parsedUri = vscode.Uri.parse(uri, true);
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri);
    if (open) {
      document = open;
    } else {
      try {
        document = await vscode.workspace.openTextDocument(parsedUri);
      } catch (err) {
        logger.error(`togglePin: could not open ${uri}`, err);
        return;
      }
    }
  }

  if (document.uri.scheme === 'untitled') {
    showNotification({ severity: 'warning', message: UNTITLED_MESSAGE });
    return;
  }
  if (!Number.isInteger(line) || line < 0 || line >= document.lineCount) {
    logger.error(`togglePin: line ${line} is outside ${uri}`);
    return;
  }
  if (pinManager.isReadOnly()) {
    showNotification({ severity: 'warning', message: READ_ONLY_MESSAGE });
    return;
  }

  const existing = pinManager
    .pinsForDocument(uri)
    .some((pin) => pin.line === line);
  if (!existing && pinManager.isOverBudget()) {
    const notification = refusalNotification('budget', pinManager.stateSizeBytes());
    if (notification) {
      showNotification(notification);
    }
    return;
  }

  const result = pinManager.togglePin(uri, line, document.lineAt(line).text);
  if (!result.ok) {
    const notification = refusalNotification(result.reason, pinManager.stateSizeBytes());
    if (notification) {
      showNotification(notification);
    } else {
      logger.error(`togglePin: refused (${result.reason}) at ${uri}:${line}`);
    }
  }
}

export async function jumpTo(deps: CommandDeps, pinIdArg?: unknown): Promise<void> {
  const { pinManager, logger } = deps;
  let pin: Pin | undefined;

  if (typeof pinIdArg === 'string' && pinIdArg !== '') {
    pin = pinManager.findPin(pinIdArg);
    if (!pin) {
      showNotification({ severity: 'error', message: STALE_PIN_MESSAGE });
      return;
    }
  } else {
    const pins = profilePins(pinManager);
    if (pins.length === 0) {
      showNotification({ severity: 'info', message: emptyProfileMessage(activeBranches(pinManager)) });
      return;
    }
    const picked = await vscode.window.showQuickPick(pins.map(toQuickPickItem), {
      placeHolder: QUICK_PICK_PLACEHOLDER,
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (!picked) {
      return;
    }
    pin = picked.pin;
  }

  if (pin.status === 'missing-file') {
    showNotification({ severity: 'error', message: `PinPoint: ${pin.relativePath} no longer exists.` });
    return;
  }

  let document: vscode.TextDocument;
  try {
    document = await vscode.workspace.openTextDocument(vscode.Uri.parse(pin.uri, true));
  } catch (err) {
    logger.error(`jumpTo: could not open ${pin.uri}`, err);
    showNotification({
      severity: 'error',
      message: `PinPoint could not open ${pin.relativePath}: ${err instanceof Error ? err.message : String(err)}`,
    });
    return;
  }

  const line = Math.max(0, Math.min(pin.line, document.lineCount - 1));
  const editor = await vscode.window.showTextDocument(document, {
    preview: false,
    preserveFocus: false,
  });
  const selection = new vscode.Selection(line, 0, line, 0);
  editor.selection = selection;
  const lineLength = document.lineAt(line).range.end.character;
  editor.revealRange(new vscode.Range(line, 0, line, lineLength), vscode.TextEditorRevealType.InCenter);
}

/** Keeps `pinpoint.readOnly` and `pinpoint.hasPins` in step with the registry (commands §8). */
export function registerContextKeys(deps: CommandDeps): vscode.Disposable {
  const { pinManager, logger } = deps;
  const sync = (): void => {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const hasPins = folders.some((f) => pinManager.pinsForFolder(f.uri.toString()).length > 0);
    void vscode.commands.executeCommand('setContext', 'pinpoint.readOnly', pinManager.isReadOnly());
    void vscode.commands.executeCommand('setContext', 'pinpoint.hasPins', hasPins);
  };
  sync();
  const subscription = pinManager.onDidChangePins(guard('pinpoint.contextKeys', logger, sync));
  return new vscode.Disposable(() => {
    subscription.dispose();
    void vscode.commands.executeCommand('setContext', 'pinpoint.readOnly', false);
    void vscode.commands.executeCommand('setContext', 'pinpoint.hasPins', false);
  });
}
