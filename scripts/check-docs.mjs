#!/usr/bin/env node
/**
 * Documentation checks for PinPoint.
 *
 * Dependency-free on purpose: the repository has no package.json until the
 * extension is scaffolded, and the documentation must be verifiable before that.
 *
 *   node scripts/check-docs.mjs
 *
 * Exits 1 if any check fails. Prints a summary even when everything passes.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', '.vscode-test', 'out', 'dist']);
const SKIP_LINK_PREFIXES = /^(https?:|mailto:|command:|#|\.\.\/\.\.\/)/i;

const failures = [];
const fail = (file, line, message) => failures.push({ file, line, message });
const toPosix = (p) => p.split(sep).join('/');
const rel = (p) => toPosix(relative(ROOT, p));

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walk(full));
    else if (name.toLowerCase().endsWith('.md')) out.push(full);
  }
  return out;
}

const files = walk(ROOT);

/** Replace fenced code with spaces, preserving line count and offsets. */
function maskFences(text) {
  return text.replace(/```[\s\S]*?```/g, (block) => block.replace(/[^\n]/g, ''));
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) if (text[i] === '\n') line += 1;
  return line;
}

function slugify(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');
}

function anchorsOf(text) {
  const seen = new Map();
  const anchors = new Set();
  for (const m of text.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)) {
    let slug = slugify(m[1]);
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    if (count > 0) slug = `${slug}-${count}`;
    anchors.add(slug);
  }
  return anchors;
}

const anchorCache = new Map();
function anchorsFor(absPath) {
  if (!anchorCache.has(absPath)) {
    anchorCache.set(absPath, anchorsOf(readFileSync(absPath, 'utf8')));
  }
  return anchorCache.get(absPath);
}

function linksIn(text) {
  const masked = maskFences(text);
  const links = [];
  for (const m of masked.matchAll(/\]\(([^)]+)\)/g)) {
    const raw = m[1].trim().replace(/\s+"[^"]*"$/, '');
    links.push({ raw, index: m.index });
  }
  return links;
}

// ---------------------------------------------------------------- links + anchors
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const { raw, index } of linksIn(text)) {
    if (!raw || SKIP_LINK_PREFIXES.test(raw)) continue;
    const [rawPath, rawAnchor] = raw.split('#');
    if (!rawPath) continue;
    let target;
    try {
      target = decodeURIComponent(rawPath);
    } catch {
      fail(rel(file), lineOf(text, index), `malformed percent-encoding in link: ${raw}`);
      continue;
    }
    const abs = resolve(
      // Issue and pull-request templates render as repository-root Markdown on
      // GitHub, so their relative links resolve from the root, not `.github/`.
      rel(file).startsWith('.github/') ? ROOT : dirname(file),
      target,
    );
    let stat;
    try {
      stat = statSync(abs);
    } catch {
      fail(rel(file), lineOf(text, index), `broken link: ${target}`);
      continue;
    }
    if (rawAnchor && stat.isFile() && abs.toLowerCase().endsWith('.md')) {
      const anchor = decodeURIComponent(rawAnchor);
      if (!anchorsFor(abs).has(anchor)) {
        fail(rel(file), lineOf(text, index), `missing anchor: ${target}#${anchor}`);
      }
    }
  }
}

// ---------------------------------------------------------------- index coverage
const indexAbs = join(ROOT, 'docs', 'README.md');
const indexPath = 'docs/README.md';
const linked = new Set();
for (const { raw } of linksIn(readFileSync(indexAbs, 'utf8'))) {
  if (!raw || SKIP_LINK_PREFIXES.test(raw)) continue;
  const rawPath = raw.split('#')[0];
  if (!rawPath) continue;
  linked.add(resolve(dirname(indexAbs), decodeURIComponent(rawPath)).toLowerCase());
}

for (const file of files) {
  if (file === indexAbs) continue;
  const underDocs = rel(file).startsWith('docs/');
  const atRootOrGithub = dirname(file) === ROOT || rel(file).startsWith('.github/');
  if (!underDocs && !atRootOrGithub) continue;
  if (!linked.has(file.toLowerCase())) {
    fail(indexPath, 0, `not listed in the documentation index: ${rel(file)}`);
  }
}

// ---------------------------------------------------------------- header block + status
for (const file of files) {
  const r = rel(file);
  if (!r.startsWith('docs/')) continue;
  if (r.startsWith('docs/archive/')) continue;

  const text = readFileSync(file, 'utf8');
  const head = text.split('\n').slice(0, 14).join('\n');
  for (const field of ['**Purpose:**', '**Audience:**', '**Source of truth:**']) {
    if (!head.includes(field)) fail(r, 0, `header block is missing ${field}`);
  }

  if (/Status:\*\* placeholder/.test(text)) {
    fail(r, 0, 'still carries the Phase-1 placeholder status banner');
  }

  const claimsUnbuilt = /not yet implemented|does not exist yet|nothing is built|specifies behavior not yet/i.test(head);
  const declaresPlanned = /Status:\s*\**\s*planned/i.test(head);
  if (claimsUnbuilt && !declaresPlanned) {
    fail(r, 0, 'describes unbuilt behavior without a "Status: planned" banner');
  }
}

// ---------------------------------------------------------------- terminology
const TERM_RULES = [
  [/`missing files?`/gi, 'write `missing-file` for the status'],
  [/\bstatus[:\s]+`?missing files?`?/gi, 'the status is `missing-file`'],
  [/\bmissing files? status/gi, 'the status is `missing-file`'],
  [/\bmarked as missing file\b/gi, 'the status is `missing-file`'],
  [/\borphan files?\b/gi, 'write "orphaned pin" or "orphaned line", never "orphan file"'],
];

for (const file of files) {
  const r = rel(file);
  if (r.startsWith('docs/archive/')) continue;
  const text = readFileSync(file, 'utf8');
  for (const [pattern, advice] of TERM_RULES) {
    for (const m of text.matchAll(pattern)) {
      fail(r, lineOf(text, m.index), `terminology: "${m[0]}" — ${advice}`);
    }
  }
}

// ---------------------------------------------------------------- retired blueprint
const stub = join(ROOT, 'docs', 'VS Code Line Pinning Extension Architecture and Implementation Plan.md');
const archived = join(ROOT, 'docs', 'archive', 'original-blueprint.md');
for (const [abs, label] of [
  [stub, 'redirect stub'],
  [archived, 'archived blueprint'],
]) {
  try {
    statSync(abs);
  } catch {
    fail('docs', 0, `missing ${label}: ${rel(abs)}`);
  }
}
if (!linked.has(stub.toLowerCase())) {
  fail(indexPath, 0, 'redirect stub is not linked from the index');
}

// ---------------------------------------------------------------- summary
const docCount = files.filter((f) => rel(f).startsWith('docs/')).length;
console.log(`check-docs: ${files.length} Markdown files (${docCount} under docs/)`);

if (failures.length === 0) {
  console.log('check-docs: links, anchors, index coverage, headers, terminology — OK');
  process.exit(0);
}

failures.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)));
for (const f of failures) {
  const where = f.line ? `${f.file}:${f.line}` : f.file;
  console.error(`  ${where}  ${f.message}`);
}
console.error(`check-docs: ${failures.length} problem(s)`);
process.exit(1);
