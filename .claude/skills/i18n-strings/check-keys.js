#!/usr/bin/env node
/**
 * Checks that vi.json and en.json hold exactly the same set of translation keys, and that each
 * pair uses the same {{interpolation}} placeholders.
 *
 * A key present in only one file renders as its raw name ("H2H.TITLE") in the other language;
 * mismatched placeholders render as an empty gap. Both are invisible until someone switches
 * language, which is why this runs as a check rather than being left to review.
 *
 *   node .claude/skills/i18n-strings/check-keys.js
 *
 * Exits 1 on any problem.
 */
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', '..', '..', 'src', 'assets', 'i18n');
const files = { vi: path.join(dir, 'vi.json'), en: path.join(dir, 'en.json') };

/** Every leaf key as a dotted path -> its string value. */
function flatten(node, prefix, out) {
  for (const [key, value] of Object.entries(node)) {
    const dotted = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) flatten(value, dotted, out);
    else out.set(dotted, String(value));
  }
  return out;
}

function placeholders(text) {
  return [...text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]).sort().join(',');
}

const loaded = {};
for (const [lang, file] of Object.entries(files)) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    console.error(`✗ cannot read ${file}`);
    process.exit(1);
  }
  try {
    loaded[lang] = flatten(JSON.parse(raw), '', new Map());
  } catch (err) {
    console.error(`✗ ${path.basename(file)} is not valid JSON: ${err.message}`);
    process.exit(1);
  }
}

const problems = [];

for (const [lang, other] of [['vi', 'en'], ['en', 'vi']]) {
  for (const key of loaded[lang].keys()) {
    if (!loaded[other].has(key)) problems.push(`missing in ${other}.json: ${key}`);
  }
}

for (const [key, viText] of loaded.vi) {
  const enText = loaded.en.get(key);
  if (enText === undefined) continue;
  const a = placeholders(viText);
  const b = placeholders(enText);
  if (a !== b) problems.push(`placeholders differ for ${key}: vi "{{${a}}}" vs en "{{${b}}}"`);
}

const counts = `vi ${loaded.vi.size} keys, en ${loaded.en.size} keys`;

if (problems.length > 0) {
  console.error(`✗ i18n check failed (${counts})\n`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error(`\n${problems.length} problem(s).`);
  process.exit(1);
}

console.log(`✓ i18n keys are in sync (${counts})`);
