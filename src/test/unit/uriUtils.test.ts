import * as assert from 'assert';
import { isUriWithin, remapUri } from '../../uriUtils';

suite('uri rename helpers (FS-01)', () => {
  test('containment matches the folder itself and its descendants only', () => {
    assert.strictEqual(isUriWithin('file:///ws/app', 'file:///ws/app'), true);
    assert.strictEqual(isUriWithin('file:///ws/app/src/a.ts', 'file:///ws/app'), true);
    assert.strictEqual(isUriWithin('file:///ws/application/a.ts', 'file:///ws/app'), false);
    assert.strictEqual(isUriWithin('file:///ws/other/a.ts', 'file:///ws/app'), false);
  });

  test('a file rename maps only that exact URI', () => {
    const renames = [{ from: 'file:///ws/app/a.ts', to: 'file:///ws/app/b.ts' }];
    assert.strictEqual(remapUri('file:///ws/app/a.ts', renames), 'file:///ws/app/b.ts');
    assert.strictEqual(remapUri('file:///ws/app/a.tsx', renames), undefined);
    assert.strictEqual(remapUri('file:///ws/app/c.ts', renames), undefined);
  });

  test('a directory rename rewrites the prefix and keeps the suffix', () => {
    const renames = [{ from: 'file:///ws/app/src', to: 'file:///ws/app/lib' }];
    assert.strictEqual(remapUri('file:///ws/app/src/a.ts', renames), 'file:///ws/app/lib/a.ts');
    assert.strictEqual(remapUri('file:///ws/app/src/deep/b.ts', renames), 'file:///ws/app/lib/deep/b.ts');
    assert.strictEqual(remapUri('file:///ws/app/source/a.ts', renames), undefined);
  });

  test('a case-only rename is applied verbatim', () => {
    const renames = [{ from: 'file:///ws/app/Readme.md', to: 'file:///ws/app/README.md' }];
    assert.strictEqual(remapUri('file:///ws/app/Readme.md', renames), 'file:///ws/app/README.md');
  });

  test('an identity or empty rename is ignored', () => {
    assert.strictEqual(remapUri('file:///ws/app/a.ts', [{ from: 'file:///a', to: 'file:///a' }]), undefined);
    assert.strictEqual(remapUri('file:///ws/app/a.ts', [{ from: '', to: 'file:///b' }]), undefined);
  });
});
