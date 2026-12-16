import * as assert from 'assert';
import { MAX_TAGS, MAX_TAG_LENGTH, isValidTagList, parseTags } from '../../tags';

suite('pin tags (TG-)', () => {
  test('TG-01 input is split, stripped of #, lowercased and de-duplicated', () => {
    assert.deepStrictEqual(parseTags('#Review, review  api,,#API'), { ok: true, tags: ['review', 'api'] });
    assert.deepStrictEqual(parseTags('   '), { ok: true, tags: [] });
  });

  test('TG-02 the tag count and length limits are errors, not truncation', () => {
    const many = Array.from({ length: MAX_TAGS + 1 }, (_, i) => `t${i}`).join(',');
    assert.strictEqual(parseTags(many).ok, false);
    assert.strictEqual(parseTags('x'.repeat(MAX_TAG_LENGTH + 1)).ok, false);
    assert.strictEqual(parseTags('x'.repeat(MAX_TAG_LENGTH)).ok, true);
    assert.strictEqual(isValidTagList(['a', 'b']), true);
    assert.strictEqual(isValidTagList(['x'.repeat(MAX_TAG_LENGTH + 1)]), false);
    assert.strictEqual(isValidTagList('a'), false);
  });
});
