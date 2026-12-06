import * as vscode from 'vscode';
import { READ_ONLY_MESSAGE, registerCommands } from './commands';
import { ConfigStore, type Config } from './config';
import { DecorationController } from './decorationController';
import { LineTracker } from './lineTracker';
import { createLogger, guard } from './log';
import { PinCodeLensProvider } from './pinCodeLensProvider';
import { PinManager } from './pinManager';
import { PinTreeDataProvider } from './pinTreeDataProvider';
import { RenderScheduler } from './renderScheduler';

let runtime: { scheduler: RenderScheduler } | undefined;

export interface PinPointApi {
  /** Snapshot of the current typed settings. */
  getConfig(): Config;
  /** Number of pins in the active branch buckets of all workspace folders. */
  getPinCount(): number;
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

  const folders = vscode.workspace.workspaceFolders ?? [];
  const pinManager = new PinManager({ storage: context.workspaceState, folders, logger });
  const scheduler = new RenderScheduler({ config: config.value, logger });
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
  runtime = { scheduler };

  context.subscriptions.push(
    pinManager,
    new LineTracker({
      pinManager,
      config: config.value,
      logger,
      radiusFor: (uri) => config.searchRadiusFor(vscode.Uri.parse(uri, true)),
    }),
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
    ...registerCommands({ pinManager, logger, tree, treeView, decorations }),
  );

  return {
    getConfig: () => ({ ...config.value }),
    getPinCount: () =>
      folders.reduce((sum, f) => sum + pinManager.pinsForFolder(f.uri.toString()).length, 0),
  };
}

export function deactivate(): void {
  // Run anything still pending while the drawing path is still valid; VS Code then
  // disposes the context subscriptions.
  runtime?.scheduler.flushNow();
  runtime = undefined;
}
