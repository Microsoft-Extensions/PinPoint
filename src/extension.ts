import * as vscode from 'vscode';
import { registerCommands } from './commands';
import { ConfigStore, type Config } from './config';
import { LineTracker } from './lineTracker';
import { createLogger, guard } from './log';
import { PinManager } from './pinManager';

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
  context.subscriptions.push(
    pinManager,
    new LineTracker({
      pinManager,
      config: config.value,
      logger,
      radiusFor: (uri) => config.searchRadiusFor(vscode.Uri.parse(uri, true)),
    }),
    vscode.window.onDidChangeWindowState(
      guard('windowState', logger, (state) => {
        if (!(state as vscode.WindowState).focused) {
          void pinManager.flush();
        }
      }),
    ),
  );

  context.subscriptions.push(...registerCommands({ pinManager, logger }));

  return {
    getConfig: () => ({ ...config.value }),
    getPinCount: () =>
      folders.reduce((sum, f) => sum + pinManager.pinsForFolder(f.uri.toString()).length, 0),
  };
}

export function deactivate(): void {
  // Disposables are released by VS Code through context.subscriptions.
}
