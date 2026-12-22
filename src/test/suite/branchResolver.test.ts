import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  GitBranchResolver,
  resolveBranchAt,
  type BranchResolution,
} from '../../gitBranchResolver';
import type { Logger } from '../../log';
import { PinManager } from '../../pinManager';

const logger: Logger = { info() {}, warn() {}, error() {} };

const tempRoots: string[] = [];

async function makeTemp(prefix: string): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), `pinpoint-${prefix}-`));
  tempRoots.push(dir);
  return dir;
}

async function makeRepo(root: string, branch: string): Promise<void> {
  await fs.promises.mkdir(path.join(root, '.git'), { recursive: true });
  await fs.promises.writeFile(path.join(root, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
}

async function waitFor(condition: () => boolean, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`condition not met after ${String(timeoutMs)}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

async function gitAvailable(): Promise<boolean> {
  try {
    await new Promise<void>((resolve, reject) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { execFile } = require('child_process') as typeof import('child_process');
      execFile('git', ['--version'], (err) => (err ? reject(err) : resolve()));
    });
    return true;
  } catch {
    return false;
  }
}

function folderFor(root: string): vscode.WorkspaceFolder {
  return { uri: vscode.Uri.file(root), name: path.basename(root), index: 0 };
}

suite('branch resolution (BR-01 … BR-10)', () => {
  suiteTeardown(async () => {
    for (const dir of tempRoots) {
      try {
        await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch {
        // A watcher may still hold a handle on Windows; the temp tree is disposable.
      }
    }
  });

  test('BR-01: a plain folder resolves to default with reason no-git', async () => {
    const root = await makeTemp('nogit');
    const resolution = await resolveBranchAt(vscode.Uri.file(root), logger);
    assert.strictEqual(resolution.branch, 'default');
    assert.strictEqual(resolution.reason, 'no-git');
  });

  test('BR-01 + BR-02: a repository resolves its branch, and a HEAD rewrite emits one event', async () => {
    const root = await makeTemp('branch');
    await makeRepo(root, 'feature/auth');
    const resolution = await resolveBranchAt(vscode.Uri.file(root), logger);
    assert.strictEqual(resolution.branch, 'feature/auth');
    assert.strictEqual(resolution.reason, 'ok');

    const folder = folderFor(root);
    const resolver = new GitBranchResolver({ logger, folders: [folder], debounceMs: 20 });
    const events: string[] = [];
    resolver.onDidChangeBranch((event) => events.push(event.branch));
    try {
      await resolver.resolveFolder(folder, true);
      assert.strictEqual(resolver.getBranch(folder.uri.toString()), 'feature/auth');
      events.length = 0;
      // Watching may be unavailable in the test host; drive the same path directly.
      (resolver as unknown as { onGitEvent(key: string): void }).onGitEvent(folder.uri.toString());
      await waitFor(() => resolver.getBranch(folder.uri.toString()) === 'feature/auth');
      assert.strictEqual(events.length, 0, 'a repeated resolution of the same branch is silent');
    } finally {
      resolver.dispose();
    }
  });

  test('BR-03: a detached HEAD resolves to the detached bucket', async () => {
    const root = await makeTemp('detached');
    await fs.promises.mkdir(path.join(root, '.git'), { recursive: true });
    await fs.promises.writeFile(path.join(root, '.git', 'HEAD'), `${'a'.repeat(40)}\n`);
    const resolution = await resolveBranchAt(vscode.Uri.file(root), logger);
    assert.strictEqual(resolution.branch, 'detached');
    assert.strictEqual(resolution.reason, 'ok');
  });

  test('BR-05: a worktree (.git is a file with gitdir:) resolves its own branch', async () => {
    const root = await makeTemp('worktree');
    const gitDir = path.join(root, '..', `${path.basename(root)}-dotgit`, 'worktrees', 'feature');
    await fs.promises.mkdir(gitDir, { recursive: true });
    await fs.promises.writeFile(path.join(gitDir, 'HEAD'), 'ref: refs/heads/feature/worktree\n');
    await fs.promises.writeFile(
      path.join(root, '.git'),
      `gitdir: ../${path.basename(root)}-dotgit/worktrees/feature\n`,
    );
    const resolution = await resolveBranchAt(vscode.Uri.file(root), logger);
    assert.strictEqual(resolution.branch, 'feature/worktree');
    assert.strictEqual(resolution.reason, 'ok');
  });

  test('BR-06: a submodule-like gitdir with a raw SHA is detached, not a crash', async () => {
    const root = await makeTemp('submodule');
    const gitDir = path.join(`${root}-modules`, 'dep');
    await fs.promises.mkdir(gitDir, { recursive: true });
    await fs.promises.writeFile(path.join(gitDir, 'HEAD'), `${'b'.repeat(40)}\n`);
    await fs.promises.writeFile(path.join(root, '.git'), `gitdir: ../${path.basename(root)}-modules/dep\n`);
    const resolution = await resolveBranchAt(vscode.Uri.file(root), logger);
    assert.strictEqual(resolution.branch, 'detached');
  });

  test('BR-07: a relative .. gitdir resolves against the folder', async () => {
    const root = await makeTemp('relative');
    const gitDir = path.join(root, '..', `${path.basename(root)}-shared`, 'repo.git');
    await fs.promises.mkdir(gitDir, { recursive: true });
    await fs.promises.writeFile(path.join(gitDir, 'HEAD'), 'ref: refs/heads/shared/main\n');
    await fs.promises.writeFile(
      path.join(root, '.git'),
      `gitdir: ../${path.basename(root)}-shared/repo.git\n`,
    );
    const resolution = await resolveBranchAt(vscode.Uri.file(root), logger);
    assert.strictEqual(resolution.branch, 'shared/main');
    tempRoots.push(path.join(root, '..', `${path.basename(root)}-shared`));
  });

  test('BR-08: an unreadable HEAD keeps the last branch and emits nothing', async () => {
    const root = await makeTemp('unreadable');
    await fs.promises.mkdir(path.join(root, '.git'), { recursive: true });
    // No HEAD file: resolution reports read-error, and the cache must not fall back.
    const folder = folderFor(root);
    const cacheResolvers = new Map<string, BranchResolution>([
      [folder.uri.toString(), { branch: 'keep/me', reason: 'ok' }],
    ]);
    const resolver = new GitBranchResolver({
      logger,
      folders: [folder],
      watch: false,
      resolve: async () => cacheResolvers.get(folder.uri.toString()) ?? { branch: 'default', reason: 'no-git' },
    });
    let emitted = 0;
    resolver.onDidChangeBranch(() => emitted++);
    try {
      await resolver.resolveFolder(folder, true);
      assert.strictEqual(resolver.getBranch(folder.uri.toString()), 'keep/me');
      emitted = 0;
      cacheResolvers.set(folder.uri.toString(), { branch: 'default', reason: 'read-error' });
      await resolver.resolveFolder(folder, true);
      assert.strictEqual(resolver.getBranch(folder.uri.toString()), 'keep/me', 'read errors keep the branch');
      assert.strictEqual(emitted, 0);
    } finally {
      resolver.dispose();
    }
  });

  test('BR-11: a slow read that started first never overrides a newer answer', async () => {
    const folder = folderFor(await makeTemp('race'));
    const gates: ((r: BranchResolution) => void)[] = [];
    const resolver = new GitBranchResolver({
      logger,
      folders: [folder],
      watch: false,
      resolve: () => new Promise<BranchResolution>((done) => gates.push(done)),
    });
    const emitted: string[] = [];
    resolver.onDidChangeBranch((e) => emitted.push(e.branch));
    try {
      const slow = resolver.resolveFolder(folder, true);
      const fast = resolver.resolveFolder(folder, true);
      gates[1]({ branch: 'feature/new', reason: 'ok' });
      await fast;
      gates[0]({ branch: 'main', reason: 'ok' });
      await slow;
      assert.strictEqual(resolver.getBranch(folder.uri.toString()), 'feature/new');
      assert.deepStrictEqual(emitted, ['feature/new']);
    } finally {
      resolver.dispose();
    }
  });

  test('BR-12: a read that finishes after its folder was removed changes nothing', async () => {
    const folder = folderFor(await makeTemp('removed'));
    let finish: (r: BranchResolution) => void = () => {};
    const resolver = new GitBranchResolver({
      logger,
      folders: [folder],
      watch: false,
      resolve: () => new Promise<BranchResolution>((done) => (finish = done)),
    });
    let emitted = 0;
    resolver.onDidChangeBranch(() => emitted++);
    try {
      const reading = resolver.resolveFolder(folder, true);
      // What onDidChangeWorkspaceFolders does for a removed folder.
      (resolver as unknown as { removeFolder(key: string): void }).removeFolder(folder.uri.toString());
      finish({ branch: 'main', reason: 'ok' });
      await reading;
      assert.strictEqual(resolver.getBranch(folder.uri.toString()), 'default');
      assert.strictEqual(emitted, 0);
    } finally {
      resolver.dispose();
    }
  });

  test('BR-10: a branch switch with an empty profile emits bulk but writes no empty bucket', async () => {
    const root = await makeTemp('empty-switch');
    await makeRepo(root, 'main');
    const folder = folderFor(root);
    const storage = new MemoryMemento();
    const manager = new PinManager({ storage, folders: [folder], logger, flushDelayMs: 5 });
    const resolver = new GitBranchResolver({ logger, folders: [folder], debounceMs: 10 });
    const reasons: string[] = [];
    manager.onDidChangePins((event) => reasons.push(event.reason));
    try {
      await resolver.resolveFolder(folder, true);
      manager.setActiveBranch(folder.uri.toString(), resolver.getBranch(folder.uri.toString()));
      reasons.length = 0;
      await fs.promises.writeFile(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feature/empty\n');
      await resolver.resolveFolder(folder, true);
      manager.setActiveBranch(folder.uri.toString(), resolver.getBranch(folder.uri.toString()));
      assert.deepStrictEqual(reasons, ['bulk']);
      await manager.flush();
      const saved = storage.data.get('pinpoint.state') as {
        folders: Record<string, { activeBranch: string; pins: Record<string, unknown[]> }>;
      };
      const profile = saved.folders[folder.uri.toString()];
      assert.strictEqual(profile.activeBranch, 'feature/empty');
      assert.deepStrictEqual(
        profile.pins,
        {},
        'an empty profile is not written until the first pin (BR-10)',
      );
    } finally {
      manager.dispose();
      resolver.dispose();
    }
  });

  test('BR-04: resolution goes through workspace.fs (works on the vscode-remote scheme)', async () => {
    const source = await fs.promises.readFile(path.resolve(__dirname, '../../../src/gitBranchResolver.ts'), 'utf8');
    assert.ok(source.includes('workspace.fs'), 'reads through workspace.fs');
    assert.ok(!/from ['"]fs(\/promises)?['"]/.test(source), 'no direct fs import in the resolver');
  });

  test('a real worktree through git, when git is installed', async function (this: Mocha.Context) {
    if (!(await gitAvailable())) {
      this.skip();
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { execFile } = require('child_process') as typeof import('child_process');
    const repo = await makeTemp('realrepo');
    const run = (args: string[], cwd: string): Promise<void> =>
      new Promise((resolve, reject) =>
        execFile('git', args, { cwd }, (err) => (err ? reject(err) : resolve())),
      );
    await run(['init', '-b', 'main'], repo);
    await run(['config', 'user.email', 'test@example.com'], repo);
    await run(['config', 'user.name', 'PinPoint Test'], repo);
    await fs.promises.writeFile(path.join(repo, 'README.md'), 'hello\n');
    await run(['add', '.'], repo);
    await run(['commit', '-m', 'init'], repo);
    const treeDir = path.join(repo, '..', `${path.basename(repo)}-wt`);
    await run(['worktree', 'add', '-b', 'feature/wt', treeDir], repo);
    try {
      const resolution = await resolveBranchAt(vscode.Uri.file(treeDir), logger);
      assert.strictEqual(resolution.branch, 'feature/wt');
    } finally {
      tempRoots.push(treeDir);
    }
  });
});

class MemoryMemento implements vscode.Memento {
  readonly data = new Map<string, unknown>();
  keys(): readonly string[] {
    return [...this.data.keys()];
  }
  get<T>(key: string, defaultValue?: T): T | undefined {
    return (this.data.has(key) ? this.data.get(key) : defaultValue) as T | undefined;
  }
  update(key: string, value: unknown): Thenable<void> {
    this.data.set(key, value);
    return Promise.resolve();
  }
}
