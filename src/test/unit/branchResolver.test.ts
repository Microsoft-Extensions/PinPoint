import * as assert from 'assert';
import * as vscode from 'vscode';
import {
  DETACHED_BRANCH,
  MAX_BRANCH_NAME_LENGTH,
  isValidBranchName,
  normalizeBranchName,
  parseHead,
  resolveGitDir,
} from '../../gitBranchResolver';

const SHA = 'a'.repeat(40);
const SHA256 = 'b'.repeat(64);

suite('branch resolution helpers (BR-03, BR-07, BR-09)', () => {
  test('BR-03: a detached SHA maps to one "detached" profile', () => {
    assert.deepStrictEqual(parseHead(`${SHA}\n`), {
      branch: DETACHED_BRANCH,
      kind: 'detached',
      sha: SHA,
    });
    // SHA-256 repositories use 64 hex characters.
    assert.strictEqual(parseHead(SHA256)?.branch, DETACHED_BRANCH);
    // Two different commits share the one bucket.
    assert.strictEqual(parseHead('c'.repeat(40))?.branch, DETACHED_BRANCH);
  });

  test('a ref line yields the branch name without its prefix', () => {
    assert.deepStrictEqual(parseHead('ref: refs/heads/feature/auth\n'), {
      branch: 'feature/auth',
      kind: 'branch',
    });
  });

  test('an unparseable HEAD is rejected', () => {
    for (const raw of ['', 'garbage', 'ref: refs/tags/v1', 'ref: refs/heads/', '1234567']) {
      assert.strictEqual(parseHead(raw), undefined, raw);
    }
  });

  test('BR-09: slashes, unicode and a trailing newline are preserved after trimming', () => {
    const parsed = parseHead('ref: refs/heads/feature/ünïcode-2\n\n');
    assert.ok(parsed);
    assert.strictEqual(parsed.branch, 'feature/ünïcode-2');
    assert.strictEqual(normalizeBranchName('  release/2026.1  '), 'release/2026.1');
  });

  test('BR-09: name validation rejects empty, over-long and control-bearing names', () => {
    assert.strictEqual(isValidBranchName('main'), true);
    assert.strictEqual(isValidBranchName('   '), false);
    assert.strictEqual(isValidBranchName('a'.repeat(MAX_BRANCH_NAME_LENGTH + 1)), false);
    assert.strictEqual(isValidBranchName('bad\u0000name'), false);
    assert.strictEqual(isValidBranchName('bad\nname'), false);
    assert.strictEqual(isValidBranchName('Feature/X'), true, 'case is preserved, not merged');
    assert.strictEqual(normalizeBranchName('   '), undefined);
  });

  test('BR-07: a relative gitdir with .. is normalized against the folder', () => {
    const base = vscode.Uri.file('/ws/app');
    const resolved = resolveGitDir(base, '../shared/.git/modules/dep');
    assert.ok(resolved);
    assert.strictEqual(resolved.fsPath.replace(/\\/g, '/'), '/ws/shared/.git/modules/dep');
  });

  test('a worktree gitdir that descends is normalized', () => {
    const base = vscode.Uri.file('/ws/app');
    const resolved = resolveGitDir(base, '.git/worktrees/feature');
    assert.ok(resolved);
    assert.strictEqual(resolved.fsPath.replace(/\\/g, '/'), '/ws/app/.git/worktrees/feature');
  });

  test('an absolute gitdir is not appended to the folder', () => {
    const base = vscode.Uri.file('/ws/app');
    const resolved = resolveGitDir(base, '/other/repo/.git');
    assert.ok(resolved);
    assert.strictEqual(resolved.fsPath.replace(/\\/g, '/'), '/other/repo/.git');
  });

  test('an over-deep or runaway gitdir is rejected', () => {
    const base = vscode.Uri.file('/ws/app');
    assert.strictEqual(resolveGitDir(base, '/'.concat('../'.repeat(13))), undefined);
    assert.strictEqual(resolveGitDir(base, 'x'.repeat(1100)), undefined);
    // More `..` than base segments cannot climb above the root.
    assert.strictEqual(resolveGitDir(base, '../../../../..'), undefined);
  });
});
