/**
 * URI string helpers shared by the pin registry, the branch resolver and the tree.
 *
 * Pins store `Uri.toString()` values, so containment is decided on the full
 * string (scheme, authority and percent-encoded path included). The comparison is
 * deliberately textual: a pin authored on a remote or virtual scheme must keep
 * that scheme, which `fsPath` would lose.
 */

/** True when `uri` is `base` or lives beneath it. */
export function isUriWithin(uri: string, base: string): boolean {
  if (uri === base) {
    return true;
  }
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return uri.startsWith(prefix);
}

export interface UriRename {
  from: string;
  to: string;
}

/**
 * Maps `uri` through the first matching rename. An exact match is a file rename;
 * a path beneath `from` is a directory rename and keeps its suffix.
 */
export function remapUri(uri: string, renames: readonly UriRename[]): string | undefined {
  for (const rename of renames) {
    if (rename.from === '' || rename.to === '' || rename.from === rename.to) {
      continue;
    }
    if (uri === rename.from) {
      return rename.to;
    }
    if (isUriWithin(uri, rename.from)) {
      const suffix = uri.slice(rename.from.length);
      return `${rename.to}${suffix}`;
    }
  }
  return undefined;
}
