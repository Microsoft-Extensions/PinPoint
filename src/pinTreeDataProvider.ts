import * as vscode from 'vscode';
import { mediaUri } from './decorationController';
import { guard, type Logger } from './log';
import type { Pin, PinChangeEvent, PinManager, PinStatus } from './pinManager';
import type { RenderScheduler } from './renderScheduler';

/** Identity-only node objects: display fields are read from `PinManager` when an item is built. */
export interface FolderNode {
  readonly kind: 'folder';
  readonly folderUri: string;
  readonly name: string;
}

export interface FileNode {
  readonly kind: 'file';
  readonly folderUri: string;
  readonly uri: string;
}

export interface PinItemNode {
  readonly kind: 'pin';
  readonly folderUri: string;
  readonly pinId: string;
  readonly fileUri: string;
}

export type PinNode = FolderNode | FileNode | PinItemNode;

export const FILE_NODE_EXPAND_LIMIT = 20;
export const PIN_DESCRIPTION_LIMIT = 60;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Numeric, case-insensitive path order so `file2.ts` sorts before `file10.ts` (tree view §5). */
/** Grey artwork is too faint on light themes, so each icon ships a dark-grey light variant. */
function pinIcon(extensionUri: vscode.Uri, name: string): { light: vscode.Uri; dark: vscode.Uri } {
  return { light: mediaUri(extensionUri, `${name}-light.svg`), dark: mediaUri(extensionUri, `${name}.svg`) };
}

export function comparePaths(a: string, b: string): number {
  return collator.compare(a, b);
}

export function truncate(text: string, max = PIN_DESCRIPTION_LIMIT): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Local-time `YYYY-MM-DD HH:mm`, matching the tooltip example in tree view §3.1. */
export function formatTimestamp(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

export function statusFooter(status: PinStatus): string {
  switch (status) {
    case 'orphaned':
      return 'orphaned — the line was removed';
    case 'missing-file':
      return 'the file no longer exists';
    default:
      return 'active';
  }
}

/**
 * Builds the pin tooltip (tree view §3.1). User text is appended with `appendText`, so a
 * note containing `[x](command:...)` is rendered literally and cannot become a link (TV-09).
 */
export function pinTooltip(pin: Pin): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  const path = pin.relativePath.replace(/`/g, '');
  md.appendMarkdown(`**Line ${pin.line + 1}** — \`${path}\``);
  if (pin.branch !== undefined && pin.branch !== '') {
    md.appendMarkdown('\n\n');
    md.appendMarkdown(`*${pin.branch.replace(/[*_`]/g, '')}*`);
  }
  if (pin.note !== undefined && pin.note !== '') {
    md.appendMarkdown('\n\n');
    md.appendText(pin.note);
  }
  if (pin.tags !== undefined && pin.tags.length > 0) {
    md.appendMarkdown('\n\n');
    md.appendText(pin.tags.map((t) => `#${t}`).join(' '));
  }
  md.appendMarkdown('\n\n');
  md.appendText(`Pinned ${formatTimestamp(pin.createdAt)} · `);
  md.appendText(statusFooter(pin.status));
  md.isTrusted = false;
  md.supportHtml = false;
  return md;
}

export function pinAccessibilityLabel(pin: Pin): string {
  const note = pin.note === undefined || pin.note === '' ? '' : `, ${pin.note}`;
  return `Line ${pin.line + 1}, ${pin.status}${note}`;
}

export interface PinTreeDeps {
  pinManager: PinManager;
  folders: readonly vscode.WorkspaceFolder[];
  extensionUri: vscode.Uri;
  scheduler: RenderScheduler;
  logger: Logger;
}

/**
 * Supplies the `pinpointExplorer` tree: `folder → file → pin` (tree view §2–6).
 *
 * Node objects are stable per identity key and cached, because VS Code resolves a granular
 * refresh by object reference: firing a freshly built object refreshes nothing. All display
 * data is read from `PinManager` in `getTreeItem`, so a cached node never shows stale lines.
 */
export class PinTreeDataProvider implements vscode.TreeDataProvider<PinNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<PinNode | undefined>();
  private readonly nodes = new Map<string, PinNode>();
  private readonly subscription: vscode.Disposable;
  private readonly dirty = new Set<string>();
  private folders: readonly vscode.WorkspaceFolder[];
  private fullDirty = false;
  private scheduled = false;
  private disposed = false;
  private treeView: vscode.TreeView<PinNode> | undefined;

  readonly onDidChangeTreeData: vscode.Event<PinNode | undefined> = this.emitter.event;

  constructor(private readonly deps: PinTreeDeps) {
    this.folders = deps.folders;
    this.subscription = deps.pinManager.onDidChangePins(
      guard('tree.pins', deps.logger, (event) => this.onPinsChanged(event as PinChangeEvent)),
    );
  }

  /**
   * Replaces the folder set after `onDidChangeWorkspaceFolders` (P4-07). A root
   * rebuild is required because the folder level itself can appear or disappear.
   */
  setFolders(folders: readonly vscode.WorkspaceFolder[]): void {
    this.folders = folders;
    this.refreshAll();
  }

  /** Keeps `view.badge` and `view.description` in step with the active profile (tree view §7). */
  attachView(view: vscode.TreeView<PinNode>): void {
    this.treeView = view;
    this.syncViewState();
  }

  getChildren(element?: PinNode): PinNode[] {
    if (element === undefined) {
      if (this.folders.length <= 1) {
        const folder = this.folders[0];
        return folder ? this.fileNodes(folder) : [];
      }
      return this.folders
        .filter((folder) => this.deps.pinManager.pinsForFolder(folder.uri.toString()).length > 0)
        .map((folder) => this.folderNode(folder));
    }
    switch (element.kind) {
      case 'folder': {
        const folder = this.folders.find(
          (candidate) => candidate.uri.toString() === element.folderUri,
        );
        return folder ? this.fileNodes(folder) : [];
      }
      case 'file':
        return this.pinNodes(element);
      default:
        return [];
    }
  }

  getParent(element: PinNode): PinNode | undefined {
    switch (element.kind) {
      case 'pin':
        return this.fileNode(element.folderUri, element.fileUri);
      case 'file': {
        if (this.folders.length <= 1) {
          return undefined;
        }
        const folder = this.folders.find(
          (candidate) => candidate.uri.toString() === element.folderUri,
        );
        return folder ? this.folderNode(folder) : undefined;
      }
      default:
        return undefined;
    }
  }

  getTreeItem(node: PinNode): vscode.TreeItem {
    switch (node.kind) {
      case 'folder':
        return this.folderItem(node);
      case 'file':
        return this.fileItem(node);
      default:
        return this.pinItem(node);
    }
  }

  /** Fires a full refresh now; used by `pinpoint.refresh` and `pinpoint.removePin` fallbacks. */
  refreshAll(): void {
    if (this.disposed) {
      return;
    }
    this.fullDirty = false;
    this.dirty.clear();
    // Nodes are rebuilt from the snapshot, so the cache must not outlive the pins it describes.
    this.nodes.clear();
    this.emitter.fire(undefined);
    this.syncViewState();
  }

  /** Fires a refresh for one file when its node is known; otherwise rebuilds the root. */
  refreshFile(uri: string): void {
    if (this.disposed) {
      return;
    }
    const node = this.nodes.get(this.fileKey(uri));
    this.emitter.fire(node);
    this.syncViewState();
  }

  /** Identity node for `treeView.reveal()`; its `getParent` chain expands the ancestors. */
  getNodeForPin(pinId: string): PinItemNode | undefined {
    const pin = this.deps.pinManager.findPin(pinId);
    if (!pin) {
      return undefined;
    }
    const folder = this.folderFor(pin.uri);
    return folder ? this.pinNode(folder.uri.toString(), pin.uri, pin.id) : undefined;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.subscription.dispose();
    this.nodes.clear();
    this.treeView = undefined;
    this.emitter.dispose();
  }

  private onPinsChanged(event: PinChangeEvent): void {
    if (event.reason === 'bulk') {
      this.fullDirty = true;
    } else {
      for (const uri of event.uris) {
        this.dirty.add(uri);
      }
    }
    this.schedule();
  }

  /** Accumulates changes until the tree lane fires, so typing repaints at most once per window. */
  private schedule(): void {
    if (this.disposed || this.scheduled) {
      return;
    }
    this.scheduled = true;
    this.deps.scheduler.scheduleTree(() => {
      this.scheduled = false;
      this.flush();
    });
  }

  private flush(): void {
    if (this.disposed) {
      return;
    }
    const full = this.fullDirty;
    const uris = [...this.dirty];
    this.fullDirty = false;
    this.dirty.clear();
    try {
      if (full) {
        this.nodes.clear();
        this.emitter.fire(undefined);
        return;
      }
      for (const uri of uris) {
        const node = this.nodes.get(this.fileKey(uri));
        if (!node || this.deps.pinManager.pinsForDocument(uri).length === 0) {
          // A new file has no node yet, and an emptied file must disappear from the tree.
          this.nodes.clear();
          this.emitter.fire(undefined);
          return;
        }
        this.emitter.fire(node);
      }
    } finally {
      this.syncViewState();
    }
  }

  private folderNode(folder: vscode.WorkspaceFolder): FolderNode {
    const folderUri = folder.uri.toString();
    const key = `folder:${folderUri}`;
    let node = this.nodes.get(key) as FolderNode | undefined;
    if (!node) {
      node = Object.freeze({ kind: 'folder', folderUri, name: folder.name });
      this.nodes.set(key, node);
    }
    return node;
  }

  private fileNode(folderUri: string, uri: string): FileNode {
    const key = this.fileKey(uri);
    let node = this.nodes.get(key) as FileNode | undefined;
    if (!node) {
      node = Object.freeze({ kind: 'file', folderUri, uri });
      this.nodes.set(key, node);
    }
    return node;
  }

  private pinNode(folderUri: string, fileUri: string, pinId: string): PinItemNode {
    const key = `pin:${pinId}`;
    let node = this.nodes.get(key) as PinItemNode | undefined;
    if (!node) {
      node = Object.freeze({ kind: 'pin', folderUri, pinId, fileUri });
      this.nodes.set(key, node);
    }
    return node;
  }

  private fileKey(uri: string): string {
    return `file:${uri}`;
  }

  private folderFor(uri: string): vscode.WorkspaceFolder | undefined {
    let best: vscode.WorkspaceFolder | undefined;
    const parsed = vscode.Uri.parse(uri, true);
    for (const folder of this.folders) {
      const base = folder.uri.path.endsWith('/') ? folder.uri.path : `${folder.uri.path}/`;
      if (
        parsed.scheme === folder.uri.scheme &&
        parsed.authority === folder.uri.authority &&
        (parsed.path === folder.uri.path || parsed.path.startsWith(base)) &&
        (!best || folder.uri.path.length > best.uri.path.length)
      ) {
        best = folder;
      }
    }
    return best;
  }

  private fileNodes(folder: vscode.WorkspaceFolder): FileNode[] {
    const folderUri = folder.uri.toString();
    const pins = this.deps.pinManager.pinsForFolder(folderUri);
    const uris = new Map<string, Pin>();
    for (const pin of pins) {
      if (!uris.has(pin.uri)) {
        uris.set(pin.uri, pin);
      }
    }
    return [...uris.entries()]
      .map(([uri, pin]) => ({ uri, label: this.fileLabel(uri, pin) }))
      .sort((a, b) => comparePaths(a.label, b.label))
      .map((entry) => this.fileNode(folderUri, entry.uri));
  }

  private pinNodes(file: FileNode): PinItemNode[] {
    return this.deps.pinManager
      .pinsForDocument(file.uri)
      .map((pin) => this.pinNode(file.folderUri, file.uri, pin.id));
  }

  private folderItem(node: FolderNode): vscode.TreeItem {
    const branch = this.deps.pinManager.getActiveBranch(node.folderUri);
    const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Collapsed);
    item.id = `pinpoint.folder:${node.folderUri}`;
    item.description = branch;
    item.iconPath = new vscode.ThemeIcon('folder');
    item.resourceUri = vscode.Uri.parse(node.folderUri, true);
    item.contextValue = 'pinpoint.folder';
    item.tooltip = `${node.name}\nbranch ${branch}`;
    item.accessibilityInformation = { label: `Folder ${node.name}, branch ${branch}` };
    return item;
  }

  private fileItem(node: FileNode): vscode.TreeItem {
    const pins = this.deps.pinManager.pinsForDocument(node.uri);
    const missing = pins.length > 0 && pins.every((pin) => pin.status === 'missing-file');
    const label = this.fileLabel(node.uri, pins[0]);
    const state =
      pins.length > 0 && pins.length <= FILE_NODE_EXPAND_LIMIT
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.Collapsed;
    const item = new vscode.TreeItem(label, state);
    item.id = `pinpoint.file:${node.uri}`;
    item.description = missing ? 'missing' : `${pins.length}`;
    item.resourceUri = vscode.Uri.parse(node.uri, true);
    item.iconPath = missing
      ? new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground'))
      : new vscode.ThemeIcon('file');
    item.contextValue = missing ? 'pinpoint.file.missing' : 'pinpoint.file';
    item.tooltip = missing
      ? `${label}\nthe file no longer exists`
      : `${label}\n${pins.length} ${pins.length === 1 ? 'pin' : 'pins'}`;
    item.accessibilityInformation = {
      label: `${label}, ${pins.length} ${pins.length === 1 ? 'pin' : 'pins'}`,
    };
    return item;
  }

  private pinItem(node: PinItemNode): vscode.TreeItem {
    const pin = this.deps.pinManager.findPin(node.pinId);
    if (!pin) {
      // The pin was removed between the refresh and this call; the next refresh drops the row.
      const item = new vscode.TreeItem('Pin no longer exists', vscode.TreeItemCollapsibleState.None);
      item.id = `pinpoint.pin:${node.pinId}`;
      item.contextValue = 'pinpoint.placeholder'; // outside the pinpoint.pin.* menu regex: no actions
      return item;
    }
    const item = new vscode.TreeItem(`Line ${pin.line + 1}`, vscode.TreeItemCollapsibleState.None);
    item.id = `pinpoint.pin:${pin.id}`;
    item.description = pin.status === 'missing-file' ? 'missing' : truncate(pin.textPreview);
    item.iconPath =
      pin.status === 'missing-file'
        ? new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground'))
        : pinIcon(this.deps.extensionUri, pin.status === 'active' ? 'pin-solid' : 'pin-orphaned');
    item.resourceUri = vscode.Uri.parse(pin.uri, true);
    item.contextValue = `pinpoint.pin.${pin.status}`;
    item.command = {
      command: 'pinpoint.jumpTo',
      title: 'Jump to Pin',
      arguments: [pin.id],
    };
    item.tooltip = pinTooltip(pin);
    item.accessibilityInformation = { label: pinAccessibilityLabel(pin) };
    return item;
  }

  private fileLabel(uri: string, pin: Pin | undefined): string {
    try {
      const parsed = vscode.Uri.parse(uri, true);
      for (const folder of this.folders) {
        const base = folder.uri.path.endsWith('/') ? folder.uri.path : `${folder.uri.path}/`;
        if (
          parsed.scheme === folder.uri.scheme &&
          parsed.authority === folder.uri.authority &&
          parsed.path.startsWith(base)
        ) {
          return parsed.path.slice(base.length);
        }
      }
      return vscode.workspace.asRelativePath(parsed, false);
    } catch {
      return pin?.relativePath ?? uri;
    }
  }

  private syncViewState(): void {
    const view = this.treeView;
    if (!view) {
      return;
    }
    const folders = this.folders;
    let count = 0;
    for (const folder of folders) {
      count += this.deps.pinManager.pinsForFolder(folder.uri.toString()).length;
    }
    if (count === 0) {
      view.badge = undefined;
    } else {
      const branches = [
        ...new Set(folders.map((folder) => this.deps.pinManager.getActiveBranch(folder.uri.toString()))),
      ];
      view.badge = {
        value: count,
        tooltip: `${count} ${count === 1 ? 'pin' : 'pins'} on ${branches.join(', ')}`,
      };
    }
    view.description =
      folders.length === 1
        ? this.deps.pinManager.getActiveBranch(folders[0].uri.toString())
        : undefined;
  }
}
