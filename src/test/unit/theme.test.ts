import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

const LITERAL_COLOUR = /(#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\()/;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

suite('theme guard', () => {
  test('UI-07 guard: source uses ThemeColor, never literal colours', () => {
    // Assets may carry #C5C5C5; TypeScript source must not.
    const src = path.resolve(__dirname, '../../../src');
    const offenders = sourceFiles(src)
      .filter((file) => !file.split(path.sep).includes('test'))
      .filter((file) => LITERAL_COLOUR.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(src, file));
    assert.deepStrictEqual(offenders, []);
  });
});
