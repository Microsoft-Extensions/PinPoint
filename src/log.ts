import * as vscode from 'vscode';

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, err?: unknown): void;
}

export interface PinPointLogger extends Logger, vscode.Disposable {
  readonly channel: vscode.OutputChannel;
}

export function createLogger(): PinPointLogger {
  const channel = vscode.window.createOutputChannel('PinPoint');
  const write = (level: string, message: string): void => {
    channel.appendLine(`${new Date().toISOString()} [${level}] ${message}`);
  };
  return {
    channel,
    info: (m) => write('info', m),
    warn: (m) => write('warn', m),
    error: (m, err) => write('error', err === undefined ? m : `${m}: ${describe(err)}`),
    dispose: () => channel.dispose(),
  };
}

function describe(err: unknown): string {
  if (err instanceof Error) {
    return err.stack ?? `${err.name}: ${err.message}`;
  }
  return String(err);
}

/**
 * Wraps an event handler so a throw is logged and swallowed, never rethrown.
 * Handlers must stay synchronous; a returned promise is not awaited.
 */
export function guard(
  label: string,
  logger: Logger,
  fn: (...args: unknown[]) => void,
): (...args: unknown[]) => void {
  return (...args: unknown[]): void => {
    try {
      fn(...args);
    } catch (err) {
      logger.error(`Handler "${label}" failed`, err);
    }
  };
}
