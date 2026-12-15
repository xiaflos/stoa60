#!/usr/bin/env node
// scripts/merge-band-links.mjs
// Copies the approved rows of tools/band-links/band-links.xlsx into the `links`
// column of tools/event-build/events.csv, for every gig of that band.
//
// Dry run by default: prints what would change. Add --write to save.
// A band that already has a different link on a row keeps it; --replace overwrites.
// Only the `links` field of changed lines is rewritten; every other byte stays as it was.
//
// Usage: node scripts/merge-band-links.mjs [--write] [--replace] [--from other.xlsx]

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateRows, parseCSV } from './validate-csv.mjs';
import { compileConfig, splitCsvLine, joinCsvLine, mergeRowLinks, BAND_COLS, SAFE_URL } from './band-links-lib.mjs';
import { readReview, workbookLock, OUT_PATH } from './find-band-links.mjs';

const ROOT     = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSV_PATH = path.join(ROOT, 'tools', 'event-build', 'events.csv');
const CFG_PATH = path.join(ROOT, 'tools', 'band-links', 'aliases.json');
const POSTERS  = path.join(ROOT, 'src', 'assets', 'images', 'posters');

const WRITE   = process.argv.includes('--write');
const REPLACE = process.argv.includes('--replace');
const FROM    = (i => i === -1 ? OUT_PATH : path.resolve(process.argv[i + 1]))(process.argv.indexOf('--from'));
const YES = /^(y|yes|x|1|ok|✓|✔|ν|ναι)$/i;

async function main() {
  if (workbookLock(FROM)) console.warn(`  ! ${path.basename(FROM)} is open in another program: using its last saved version. Save it first if you changed it.`);
  const cfg = compileConfig(JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')));
  const review = await readReview(FROM);
  if (!review.size) { console.error(`✖ no review rows in ${FROM} — run npm run links:find first`); process.exit(1); }

  const approved = new Map();
  const rejected = [];
  for (const r of review.values()) {
    if (!YES.test(r.approve)) continue;
    if (!SAFE_URL.test(r.url)) { rejected.push(`${r.band}: "${r.url}" is not a plain http(s) URL`); continue; }
    approved.set(r.key, r.url);
  }
  for (const msg of rejected) console.warn(`  ! skipped ${msg}`);
  console.log(`[merge] ${approved.size} approved band links`);
  if (!approved.size) return;

  const raw = fs.readFileSync(CSV_PATH, 'utf8');
  const EOL = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(EOL);
  const header = splitCsvLine(lines[0]).map(h => h.trim());
  const col = name => header.indexOf(name);
  const linksAt = col('links');
  if (linksAt === -1) throw new Error('events.csv has no links column');

  let rowsChanged = 0, linksAdded = 0;
  const conflicts = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const fields = splitCsvLine(lines[i]);
    if (joinCsvLine(fields) !== lines[i]) { console.warn(`  ! line ${i + 1} would not survive a rewrite; left alone`); continue; }
    const cells = BAND_COLS.map(c => fields[col(c)] ?? '');
    const r = mergeRowLinks(fields[linksAt], cells, cfg.keyOf, approved, { replace: REPLACE });
    for (const c of r.conflicts) conflicts.push(`line ${i + 1} ${fields[0]} ${c.name}: has ${c.current}, approved ${c.approved}`);
    if (!r.added.length) continue;
    fields[linksAt] = r.links;
    lines[i] = joinCsvLine(fields);
    rowsChanged++; linksAdded += r.added.length;
    console.log(`  ${fields[0]}  + ${r.added.map(a => `${a.name}${a.replaced ? ' (replaced)' : ''}`).join(', ')}`);
  }

  if (conflicts.length) {
    console.log(`\n[merge] ${conflicts.length} row(s) already link a band elsewhere${REPLACE ? ' (replaced)' : ' (kept; --replace to overwrite)'}:`);
    for (const c of conflicts) console.log('  ' + c);
  }

  const out = lines.join(EOL);
  const errors = validateRows(parseCSV(out), rel => fs.existsSync(path.join(POSTERS, rel)));
  if (errors.length) {
    console.error(`\n✖ the merged CSV would not validate; nothing written:`);
    for (const e of errors) console.error('  - ' + e);
    process.exit(1);
  }

  console.log(`\n[merge] ${linksAdded} link(s) on ${rowsChanged} row(s)`);
  if (!WRITE) { console.log('[merge] dry run — nothing written. Re-run with --write to save events.csv.'); return; }
  if (!rowsChanged) return;
  fs.writeFileSync(CSV_PATH, out, 'utf8');
  console.log(`[merge] wrote ${path.relative(ROOT, CSV_PATH)} — npm run build regenerates events.ts from it`);
}

main().catch(err => { console.error(err); process.exit(1); });
