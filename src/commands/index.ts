import * as vscode from 'vscode';
import type { DecorationController } from '../decorationController';
import type { GitBranchResolver } from '../gitBranchResolver';
import type { LineTracker } from '../lineTracker';
import { guard, type Logger } from '../log';
import { MAX_NOTE_LENGTH, type Pin, type PinManager, type Result } from '../pinManager';
import type { PinTreeDataProvider, PinNode } from '../pinTreeDataProvider';
import { parseTags } from '../tags';

export const READ_ONLY_MESSAGE =
  'PinPoint is read-only because its stored data was written by a newer version.';
export const UNTITLED_MESSAGE = 'PinPoint cannot pin an unsaved file. Save it first.';
export const OUTSIDE_WORKSPACE_MESSAGE = 'PinPoint can only pin files inside the current workspace.';
export const STALE_PIN_MESSAGE = 'That pin no longer exists.';
export const QUICK_PICK_PLACEHOLDER = 'Jump to a pin';
export const NO_PIN_ON_LINE_MESSAGE = 'No pin on this line.';
export const NOTE_PLACEHOLDER = 'Leave empty to remove the note';
export const NOTE_TOO_LONG_MESSAGE = `A note is limited to ${String(MAX_NOTE_LENGTH)} characters.`;

export interface CommandDeps {
  pinManager: PinManager;
  logger: Logger;
  /** Optional so command tests can construct the module without a tree. */
  tree?: PinTreeDataProvider;
  /** Optional; used to select the jumped-to pin in the sidebar. */
  treeView?: vscode.TreeView<PinNode>;
  /** Optional so command tests can construct the module without decorations. */
  decorations?: DecorationController;
  /** Optional; `pinpoint.refresh` re-resolves branches and `togglePin` asks before pinning. */
  branch?: GitBranchResolver;
  /** Optional; used to reconcile the incoming branch after a `refresh`-driven switch. */
  lineTracker?: LineTracker;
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

const pathCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** All pins in the active profile, across every workspace folder, in tree order. */
export function profilePins(pinManager: PinManager): Pin[] {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return folders
    .flatMap((folder) => [...pinManager.pinsForFolder(folder.uri.toString())])
    .sort((a, b) => pathCollator.compare(a.relativePath, b.relativePath) || a.line - b.line);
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
    vscode.commands.registerCommand('pinpoint.setNote', run('pinpoint.setNote', (a) => setNote(deps, a))),
    vscode.commands.registerCommand('pinpoint.setTags', run('pinpoint.setTags', (a) => setTags(deps, a))),
    vscode.commands.registerCommand('pinpoint.removePin', run('pinpoint.removePin', (a) => removePin(deps, a))),
    vscode.commands.registerCommand('pinpoint.revealFile', run('pinpoint.revealFile', (a) => revealFile(deps, a))),
    vscode.commands.registerCommand('pinpoint.refresh', run('pinpoint.refresh', () => refresh(deps))),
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

  // Re-resolve the branch if the cached answer is stale, so a pin created right after
  // an external `git checkout` lands in the correct profile (branch isolation §4).
  if (deps.branch) {
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(uri, true));
    if (folder) {
      try {
        await deps.branch.ensureFresh(folder);
        pinManager.setActiveBranch(folder.uri.toString(), deps.branch.getBranch(folder.uri.toString()));
      } catch (err) {
        logger.error(`togglePin: could not refresh the branch for ${folder.uri.toString()}`, err);
      }
    }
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

  const node = deps.tree?.getNodeForPin(pin.id);
  if (node && deps.treeView) {
    try {
      await deps.treeView.reveal(node, { select: true, focus: false, expand: true });
    } catch (err) {
      // Reveal is a convenience; the editor jump already succeeded.
      logger.error(`jumpTo: could not reveal ${pin.relativePath} in the view`, err);
    }
  }
}

/** Finds the pin on the active editor's cursor line, if any (commands §4 cursor-line fallback). */
export function pinOnCursorLine(pinManager: PinManager): Pin | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return undefined;
  }
  const uri = editor.document.uri.toString();
  const line = editor.selection.active.line;
  return pinManager.pinsForDocument(uri).find((pin) => pin.line === line);
}

/** Validates a note against the 2000-character limit (commands §4, C6). */
export function validateNote(note: string): string | undefined {
  return note.length > MAX_NOTE_LENGTH ? NOTE_TOO_LONG_MESSAGE : undefined;
}

/** Tree menus pass the node element, while the palette and tests pass a plain id. */
export function pinIdFrom(arg: unknown): string | undefined {
  if (typeof arg === 'string') {
    return arg === '' ? undefined : arg;
  }
  if (arg !== null && typeof arg === 'object') {
    const node = arg as { kind?: unknown; pinId?: unknown };
    if (node.kind === 'pin' && typeof node.pinId === 'string' && node.pinId !== '') {
      return node.pinId;
    }
  }
  return undefined;
}

/** Tree file/reveal menus pass a node; the palette path has no argument. */
export function uriFrom(arg: unknown): string | undefined {
  if (typeof arg === 'string') {
    return arg === '' ? undefined : arg;
  }
  if (arg !== null && typeof arg === 'object') {
    const node = arg as { kind?: unknown; uri?: unknown; fileUri?: unknown };
    if (node.kind === 'file' && typeof node.uri === 'string' && node.uri !== '') {
      return node.uri;
    }
    if (node.kind === 'pin' && typeof node.fileUri === 'string' && node.fileUri !== '') {
      return node.fileUri;
    }
  }
  return undefined;
}

/** The pin a note/tag edit targets: the tree or palette argument, else the cursor line. Notifies on failure. */
function editablePin(deps: CommandDeps, pinIdArg: unknown, command: string): Pin | undefined {
  const { pinManager, logger } = deps;
  const pinId = pinIdFrom(pinIdArg);
  let pin: Pin | undefined;
  if (pinId !== undefined) {
    pin = pinManager.findPin(pinId);
    if (!pin) {
      logger.error(`${command}: unknown pin id ${pinId}`);
      return undefined;
    }
  } else {
    pin = pinOnCursorLine(pinManager);
    if (!pin) {
      showNotification({ severity: 'info', message: NO_PIN_ON_LINE_MESSAGE });
      return undefined;
    }
  }
  if (pinManager.isReadOnly()) {
    showNotification({ severity: 'warning', message: READ_ONLY_MESSAGE });
    return undefined;
  }
  return pin;
}

export async function setNote(deps: CommandDeps, pinIdArg?: unknown): Promise<void> {
  const { pinManager, logger } = deps;
  const pin = editablePin(deps, pinIdArg, 'setNote');
  if (!pin) {
    return;
  }

  const value = await vscode.window.showInputBox({
    title: `Note for line ${pin.line + 1}`,
    prompt: pin.textPreview,
    value: pin.note ?? '',
    placeHolder: NOTE_PLACEHOLDER,
    validateInput: (text) => {
      const problem = validateNote(text);
      if (problem) {
        return problem;
      }
      return pinManager.isOverBudget() && text !== ''
        ? 'PinPoint storage is full. Remove unused pins to add a note.'
        : undefined;
    },
  });
  if (value === undefined) {
    return;
  }

  const result = pinManager.setNote(pin.id, value);
  if (!result.ok) {
    const notification = refusalNotification(result.reason, pinManager.stateSizeBytes());
    if (notification) {
      showNotification(notification);
    } else {
      logger.error(`setNote: refused (${result.reason}) for ${pin.id}`);
    }
  }
}

export async function setTags(deps: CommandDeps, pinIdArg?: unknown): Promise<void> {
  const { pinManager, logger } = deps;
  const pin = editablePin(deps, pinIdArg, 'setTags');
  if (!pin) {
    return;
  }
  const value = await vscode.window.showInputBox({
    title: `Tags for line ${pin.line + 1}`,
    prompt: 'Separate tags with commas or spaces. Leave empty to remove all tags.',
    value: (pin.tags ?? []).join(', '),
    placeHolder: 'review, api',
    validateInput: (text) => {
      const parsed = parseTags(text);
      return parsed.ok ? undefined : parsed.message;
    },
  });
  if (value === undefined) {
    return;
  }
  const parsed = parseTags(value);
  if (!parsed.ok) {
    return;
  }
  const result = pinManager.setTags(pin.id, parsed.tags);
  if (!result.ok) {
    const notification = refusalNotification(result.reason, pinManager.stateSizeBytes());
    if (notification) {
      showNotification(notification);
    } else {
      logger.error(`setTags: refused (${result.reason}) for ${pin.id}`);
    }
  }
}

export async function removePin(deps: CommandDeps, pinIdArg?: unknown): Promise<void> {
  const { pinManager, logger } = deps;
  const pinId = pinIdFrom(pinIdArg);
  if (pinId === undefined) {
    logger.error('removePin: missing pin id');
    return;
  }
  const result = pinManager.removePin(pinId);
  if (!result.ok) {
    const notification = refusalNotification(result.reason, pinManager.stateSizeBytes());
    if (notification) {
      showNotification(notification);
    } else {
      logger.error(`removePin: refused (${result.reason}) for ${pinId}`);
    }
    return;
  }
  if (!result.value) {
    logger.error(`removePin: unknown pin id ${pinId}`);
  }
}

export async function revealFile(deps: CommandDeps, uriArg?: unknown): Promise<void> {
  const { logger } = deps;
  const uriValue = uriFrom(uriArg);
  if (uriValue === undefined) {
    logger.error('revealFile: missing uri');
    return;
  }
  let uri: vscode.Uri;
  try {
    uri = vscode.Uri.parse(uriValue, true);
  } catch (err) {
    logger.error(`revealFile: invalid uri ${uriValue}`, err);
    return;
  }
  const label = vscode.workspace.asRelativePath(uri, false);
  let document: vscode.TextDocument;
  try {
    document = await vscode.workspace.openTextDocument(uri);
  } catch (err) {
    logger.error(`revealFile: could not open ${uriValue}`, err);
    showNotification({ severity: 'error', message: `PinPoint: ${label} no longer exists.` });
    return;
  }
  try {
    await vscode.window.showTextDocument(document, { preview: false, preserveFocus: false });
  } catch (err) {
    logger.error(`revealFile: could not show ${uriValue}`, err);
    showNotification({
      severity: 'error',
      message: `PinPoint could not open ${label}: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
}

export async function refresh(deps: CommandDeps): Promise<void> {
  if (deps.branch) {
    try {
      await deps.branch.resolveAll();
    } catch (err) {
      deps.logger.error('refresh: could not re-resolve branches', err);
    }
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const folderUri = folder.uri.toString();
      deps.pinManager.setActiveBranch(folderUri, deps.branch.getBranch(folderUri));
    }
    // The active buckets may now describe text the files no longer hold.
    for (const document of vscode.workspace.textDocuments) {
      try {
        deps.lineTracker?.reconcileDocument(document.uri.toString(), {
          lineCount: document.lineCount,
          lineText: (line) => document.lineAt(line).text,
        });
      } catch (err) {
        deps.logger.error(`refresh: could not reconcile ${document.uri.toString()}`, err);
      }
    }
  }
  deps.tree?.refreshAll();
  deps.decorations?.refreshAll();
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
