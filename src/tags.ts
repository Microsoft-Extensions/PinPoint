/** Limits on pin tags; `decodePin` enforces the same ones on load (data-model §2). */
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 32;

export type TagParse = { ok: true; tags: string[] } | { ok: false; message: string };

/** Splits user input on commas and whitespace; drops a leading `#`, lowercases, removes duplicates. */
export function parseTags(input: string): TagParse {
  const tags = [
    ...new Set(
      input
        .split(/[\s,]+/)
        .map((t) => t.replace(/^#+/, '').toLowerCase())
        .filter((t) => t !== ''),
    ),
  ];
  if (tags.length > MAX_TAGS) {
    return { ok: false, message: `A pin can have at most ${MAX_TAGS} tags.` };
  }
  const long = tags.find((t) => t.length > MAX_TAG_LENGTH);
  if (long !== undefined) {
    return { ok: false, message: `Tags are at most ${MAX_TAG_LENGTH} characters: "${long}".` };
  }
  return { ok: true, tags };
}

/** True when `tags` is a valid stored tag list (used when decoding persisted state). */
export function isValidTagList(tags: unknown): tags is string[] {
  return (
    Array.isArray(tags) &&
    tags.length <= MAX_TAGS &&
    tags.every((t) => typeof t === 'string' && t.length <= MAX_TAG_LENGTH)
  );
}
