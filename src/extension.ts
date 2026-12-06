import * as vscode from 'vscode';
import { READ_ONLY_MESSAGE, registerCommands } from './commands';
import { ConfigStore, type Config } from './config';
import { DecorationController } from './decorationController';
import { FileSystemWatch } from './fileSystemWatch';
import { GitBranchResolver } from './gitBranchResolver';
import { LineTracker } from './lineTracker';
import { createLogger, guard } from './log';
import { PinCodeLensProvider } from './pinCodeLensProvider';
import { PinManager } from './pinManager';
import { PinTreeDataProvider } from './pinTreeDataProvider';
import { RenderScheduler } from './renderScheduler';

/** Runtime handles kept for `deactivate()`, which cannot reach the extension context. */
let runtime:
  | {
      scheduler: RenderScheduler;
      pinManager: PinManager;
      branch: GitBranchResolver;
    }
  | undefined;

export interface PinPointApi {
  /** Snapshot of the current typed settings. */
  getConfig(): Config;
  /** Number of pins in the active branch buckets of all workspace folders. */
  getPinCount(): number;
  /** Active branch for a workspace folder URI, or `default` when none was supplied. */
  getBranch(folderUri: string): string;
}

export function activate(context: vscode.ExtensionContext): PinPointApi {
  const logger = createLogger();
  context.subscriptions.push(logger);
  logger.info(`PinPoint ${String(context.extension.packageJSON.version)} activated`);

  if (context.extensionMode !== vscode.ExtensionMode.Production) {
    // Dev-only demo of failure containment; not contributed in the manifest.
    context.subscriptions.push(
      vscode.commands.registerCommand(
        'pinpoint.dev.throw',
        guard('pinpoint.dev.throw', logger, () => {
          throw new Error('Intentional error from guarded handler');
        }),
      ),
    );
  }

  const config = new ConfigStore(logger);
  context.subscriptions.push(config);

  let folders = vscode.workspace.workspaceFolders ?? [];
  const pinManager = new PinManager({ storage: context.workspaceState, folders, logger });
  const scheduler = new RenderScheduler({ config: config.value, logger });
  const branch = new GitBranchResolver({ logger, folders });

  const decorations = new DecorationController({
    context,
    pinManager,
    config: config.value,
    scheduler,
    logger,
  });
  const codeLens = new PinCodeLensProvider({ pinManager, config: config.value });
  const tree = new PinTreeDataProvider({
    pinManager,
    folders,
    extensionUri: context.extensionUri,
    scheduler,
    logger,
  });
  const treeView = vscode.window.createTreeView('pinpointExplorer', {
    treeDataProvider: tree,
    showCollapseAll: true,
  });
  tree.attachView(treeView);
  treeView.message = pinManager.isReadOnly() ? READ_ONLY_MESSAGE : undefined;

  const lineTracker = new LineTracker({
    pinManager,
    config: config.value,
    logger,
    radiusFor: (uri) => config.searchRadiusFor(vscode.Uri.parse(uri, true)),
    isBranchPending: (uri) => {
      const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(uri, true));
      return folder !== undefined && branch.isPending(folder.uri.toString());
    },
  });

  const fileSystem = new FileSystemWatch({
    pinManager,
    logger,
    reconcile: (document) => {
      lineTracker.reconcileDocument(document.uri.toString(), {
        lineCount: document.lineCount,
        lineText: (line) => document.lineAt(line).text,
      });
    },
  });

  runtime = { scheduler, pinManager, branch };

  /** Loads the resolved branch into `PinManager` and reconciles the now-visible pins. */
  const applyBranch = (folderUri: string): void => {
    pinManager.setActiveBranch(folderUri, branch.getBranch(folderUri));
    fileSystem.reconcileOpenDocuments(
      vscode.workspace.textDocuments.map((document) => document.uri.toString()),
    );
  };

  // PinManager must be subscribed before the resolver starts emitting (internal API §11).
  context.subscriptions.push(
    pinManager,
    branch,
    vscode.workspace.onDidChangeWorkspaceFolders(
      guard('workspace.folders', logger, () => {
        folders = vscode.workspace.workspaceFolders ?? [];
        pinManager.setFolders(folders);
        tree.setFolders(folders);
        for (const folder of folders) {
          const folderUri = folder.uri.toString();
          void branch
            .resolveFolder(folder, true)
            .then((result) => {
              if (result.reason !== 'read-error') {
                applyBranch(folderUri);
              }
            })
            .catch((err) => logger.error(`could not resolve ${folderUri}`, err));
        }
      }),
    ),
    branch.onDidChangeBranch(
      guard('branch.changed', logger, (change) => {
        const event = change as { folderUri: string; branch: string };
        pinManager.setActiveBranch(event.folderUri, event.branch);
        // The new branch's pins were stored against whatever the file held at write
        // time; reconcile them against the text on disk now (branch isolation §6).
        fileSystem.reconcileOpenDocuments(
          vscode.workspace.textDocuments.map((document) => document.uri.toString()),
        );
      }),
    ),
    lineTracker,
    fileSystem,
    scheduler,
    decorations,
    codeLens,
    tree,
    treeView,
    vscode.languages.registerCodeLensProvider('*', codeLens),
    vscode.window.onDidChangeTextEditorSelection(
      guard('codeLens.selection', logger, () =>
        scheduler.scheduleCodeLens(() => codeLens.refresh()),
      ),
    ),
    vscode.window.onDidChangeActiveTextEditor(
      guard('codeLens.activeEditor', logger, () =>
        scheduler.scheduleCodeLens(() => codeLens.refresh(true)),
      ),
    ),
    pinManager.onDidChangePins(
      guard('codeLens.pins', logger, () =>
        scheduler.scheduleCodeLens(() => codeLens.refresh()),
      ),
    ),
    config.onDidChange(
      guard('config.decorations', logger, (keys) => {
        const changed = keys as readonly (keyof Config)[];
        if (changed.includes('decorationStyle')) {
          decorations.recreateTypes();
        }
        if (changed.includes('showCodeLens')) {
          scheduler.scheduleCodeLens(() => codeLens.refresh(true));
        }
      }),
    ),
    vscode.window.onDidChangeWindowState(
      guard('windowState', logger, (state) => {
        if (!(state as vscode.WindowState).focused) {
          void pinManager.flush();
        }
      }),
    ),
  );

  context.subscriptions.push(
    ...registerCommands({ pinManager, logger, tree, treeView, decorations, branch, lineTracker }),
  );

  // Resolve initial branches before the first render, so pins land in the right
  // bucket rather than the default one (overview §4 step 3).
  for (const folder of folders) {
    const folderUri = folder.uri.toString();
    void branch
      .resolveFolder(folder, true)
      .then((result) => {
        if (result.reason !== 'read-error') {
          applyBranch(folderUri);
        }
      })
      .catch((err) => logger.error(`could not resolve ${folderUri}`, err));
  }

  return {
    getConfig: () => ({ ...config.value }),
    getPinCount: () =>
      folders.reduce((sum, f) => sum + pinManager.pinsForFolder(f.uri.toString()).length, 0),
    getBranch: (folderUri) => pinManager.getActiveBranch(folderUri),
  };
}

export async function deactivate(): Promise<void> {
  // Run anything still pending while the drawing path is still valid; VS Code then
  // disposes the context subscriptions. Dispose the resolver before the manager so a
  // late branch event cannot mutate a half-disposed registry (internal API §13).
  runtime?.scheduler.flushNow();
  runtime?.branch.dispose();
  await runtime?.pinManager.flush();
  runtime = undefined;
}
