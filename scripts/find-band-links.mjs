#!/usr/bin/env node
// scripts/find-band-links.mjs
// Finds a music link for every band in tools/event-build/events.csv and writes
// a review workbook, tools/band-links/band-links.xlsx. Nothing in events.csv is
// changed: mark rows with "y" in the approve column, then run merge-band-links.mjs.
//
// Sources, cheapest first:
//   1. links already in events.csv          (another gig of the same band)
//   2. tools/bands_db/bands_db.xlsx         (hyperlinks in the booking database)
//   3. Bandcamp: probes name.bandcamp.com   (its search page blocks scripts)
//   4. MusicBrainz web service              (official API, 1 request/second)
//
// Usage: node scripts/find-band-links.mjs [--limit N] [--only "NAME,NAME"] [--refresh] [--no-bandcamp] [--no-musicbrainz]
// Re-running continues where it stopped; rows you approved are never touched.

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { parseCSV } from './validate-csv.mjs';
import { parsePairs } from './csv-to-ts.mjs';
import {
  compileConfig, collectBands, displayName, sameName, sameInitials, slugCandidates, isGreekLocation, mentionsGreece, isUserOwned,
  classifyUrl, rankCandidates, TIERS,
} from './band-links-lib.mjs';

const ROOT     = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSV_PATH = path.join(ROOT, 'tools', 'event-build', 'events.csv');
const DB_PATH  = path.join(ROOT, 'tools', 'bands_db', 'bands_db.xlsx');
const OUT_DIR  = path.join(ROOT, 'tools', 'band-links');
const CFG_PATH = path.join(OUT_DIR, 'aliases.json');
export const OUT_PATH = path.join(OUT_DIR, 'band-links.xlsx');

// Generic client name: no project or personal details go to outside services.
const UA = 'band-link-finder/0.1 (local research script)';

// ── Args ───────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const arg = name => { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1]; };
const LIMIT   = Number(arg('--limit') ?? Infinity);
const ONLY    = arg('--only')?.split(',').map(s => s.trim()).filter(Boolean);
const REFRESH = argv.includes('--refresh');
const REDO    = arg('--redo')?.split(',').map(s => s.trim()).filter(Boolean);
const USE_BC  = !argv.includes('--no-bandcamp');
const USE_MB  = !argv.includes('--no-musicbrainz');

// ── HTTP: one polite queue per host, retries on busy/limit responses ───────
const sleep = ms => new Promise(r => setTimeout(r, ms));
function limiter(gapMs) {
  let chain = Promise.resolve();
  return fn => {
    const run = chain.then(fn);
    chain = run.catch(() => {}).then(() => sleep(gapMs));
    return run;
  };
}
const bcQueue = limiter(700);
const mbQueue = limiter(1500);

async function get(url, { redirect = 'follow', json = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { redirect, headers: { 'User-Agent': UA, Accept: json ? 'application/json' : 'text/html' }, signal: AbortSignal.timeout(20000) });
      if ((res.status === 503 || res.status === 429) && attempt < 5) { await sleep(3000 * (attempt + 1) ** 2); continue; }
      return res;
    } catch (err) {
      if (attempt < 2) { await sleep(3000); continue; }
      throw err;
    }
  }
}

// ── Source 2: the booking database ─────────────────────────────────────────
function cellText(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map(t => t.text).join('');
    if (v.text) return typeof v.text === 'object' ? cellText(v.text) : String(v.text);
    if (v.result != null) return String(v.result);
  }
  return String(v);
}
function cellUrl(v) {
  if (v && typeof v === 'object' && v.hyperlink && /^https?:/i.test(v.hyperlink)) return v.hyperlink;
  const m = cellText(v).match(/https?:\/\/[^\s"'<>|]+/i);
  return m ? m[0] : '';
}

async function loadBandsDb() {
  const out = [];   // { name, url, sheet }
  if (!fs.existsSync(DB_PATH)) return out;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(DB_PATH);
  for (const ws of wb.worksheets) {
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const name = cellText(row.getCell(1).value).trim();
      if (!name) return;
      // The name cell itself is often the hyperlink; otherwise use the next column (Genre/Contact).
      const url = cellUrl(row.getCell(1).value) || cellUrl(row.getCell(2).value);
      if (url) out.push({ name, url, sheet: ws.name });
    });
  }
  return out;
}

// ── Source 3: Bandcamp ─────────────────────────────────────────────────────
const decode = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

async function probeBandcamp(slug) {
  const root = `https://${slug}.bandcamp.com/`;
  const res = await bcQueue(() => get(root, { redirect: 'manual' }));
  let pageUrl = root, html;
  if (res.status >= 300 && res.status < 400) {
    const loc = new URL(res.headers.get('location') ?? '', root);
    if (loc.hostname === 'bandcamp.com' || loc.hostname === 'www.bandcamp.com') return null;   // unclaimed name → signup page
    pageUrl = loc.href;
    const page = await bcQueue(() => get(pageUrl));
    if (!page.ok) return null;
    html = await page.text();
  } else if (res.ok) {
    html = await res.text();
  } else return null;

  const parse = h => ({
    name: decode(h.match(/property="og:site_name"\s+content="([^"]*)"/)?.[1]
      ?? h.match(/data-band="\{[^"]*?&quot;name&quot;:&quot;(.*?)&quot;/)?.[1] ?? ''),
    location: decode(h.match(/class="location[^"]*"[^>]*>([^<]*)</)?.[1] ?? ''),
    bio: decode((h.match(/id="bio-text"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')),
  });
  let { name: siteName, location, bio } = parse(html);
  // A discography-grid front page has no location: read it from the first release.
  if (!location) {
    const first = html.match(/href="(\/(?:album|track)\/[^"?#]+)"/)?.[1];
    if (first) {
      const rel = await bcQueue(() => get(new URL(first, pageUrl).href)).catch(() => null);
      if (rel?.ok) { const p = parse(await rel.text()); location = p.location; siteName ||= p.name; bio ||= p.bio; }
    }
  }
  // Link the band's own page, not whichever album it redirects to.
  const custom = new URL(pageUrl).hostname.endsWith('.bandcamp.com') ? root : new URL(pageUrl).origin + '/';
  return { url: custom, siteName, location, bio };
}

async function fromBandcamp(spellings) {
  const cands = [];
  const slugs = [...new Set(spellings.flatMap(s => slugCandidates(s)))].slice(0, 16);
  for (const slug of slugs) {
    const hit = await probeBandcamp(slug).catch(() => null);
    if (!hit) continue;
    const exact = spellings.some(s => sameName(s, hit.siteName));
    const nameOk = exact || spellings.some(s => sameInitials(s, hit.siteName));
    // No location on the page: a bio that names a Greek place counts instead.
    const bioGreek = !hit.location && mentionsGreece(hit.bio);
    const greek = isGreekLocation(hit.location) || bioGreek;
    // Exact name + Greek place = high. Initials, or a Greek place under another name, need a look.
    const confidence = exact && greek ? 'high' : (nameOk && greek) || (nameOk && !hit.location) || greek ? 'medium' : 'low';
    cands.push({ url: hit.url, tier: 'bandcamp', confidence, source: 'bandcamp',
      evidence: `Bandcamp page "${hit.siteName || '?'}" · ${hit.location || (bioGreek ? 'bio mentions Greece' : 'no location')}${exact ? '' : nameOk ? ' · initials match' : ' · name differs'}` });
    if (confidence === 'high') break;
  }
  return cands;
}

// ── Source 4: MusicBrainz ──────────────────────────────────────────────────
async function fromMusicBrainz(spellings) {
  const name = spellings[0];
  const q = `artist:"${name.replace(/["\\]/g, ' ')}"`;
  const res = await mbQueue(() => get(`https://musicbrainz.org/ws/2/artist?query=${encodeURIComponent(q)}&fmt=json&limit=5`, { json: true }));
  if (!res.ok) throw new Error(`search HTTP ${res.status}`);
  const { artists = [] } = await res.json();
  // A stated country wins: a US band born in Athens, Georgia is not Greek.
  const greekOf = a => a.country ? a.country === 'GR' : isGreekLocation(a.area?.name) || isGreekLocation(a['begin-area']?.name);
  const matches = artists.filter(a => (a.score ?? 0) >= 80 &&
    spellings.some(s => sameName(s, a.name) || (a.aliases ?? []).some(al => sameName(s, al.name))));
  if (!matches.length) return [];
  const pick = matches.find(greekOf) ?? matches[0];
  const greek = greekOf(pick);
  const placed = pick.country || pick.area?.name;
  const confidence = greek ? 'high' : placed ? 'low' : 'medium';

  const rel = await mbQueue(() => get(`https://musicbrainz.org/ws/2/artist/${pick.id}?inc=url-rels&fmt=json`, { json: true }));
  if (!rel.ok) throw new Error(`url lookup HTTP ${rel.status}`);
  const { relations = [] } = await rel.json();
  const where = [pick.area?.name, pick.country].filter(Boolean).join(', ') || 'no location';
  return relations
    .filter(r => r.url?.resource && !r.ended)
    .map(r => ({ url: r.url.resource, tier: classifyUrl(r.url.resource), confidence, source: 'musicbrainz',
      evidence: `MusicBrainz "${pick.name}" · ${where}${pick.disambiguation ? ' · ' + pick.disambiguation : ''}${matches.length > 1 ? ` · ${matches.length} artists share the name` : ''}` }))
    .filter(c => c.tier);
}

// ── Review workbook ────────────────────────────────────────────────────────
export const COLUMNS = [
  { key: 'approve', header: 'approve', width: 9 },
  { key: 'band', header: 'band', width: 30 },
  { key: 'status', header: 'status', width: 10 },
  { key: 'confidence', header: 'confidence', width: 11 },
  { key: 'tier', header: 'tier', width: 11 },
  { key: 'url', header: 'url', width: 48 },
  { key: 'source', header: 'source', width: 12 },
  { key: 'evidence', header: 'evidence', width: 60 },
  { key: 'alternatives', header: 'alternatives', width: 60 },
  { key: 'appearances', header: 'gigs', width: 6 },
  { key: 'spellings', header: 'spellings in events.csv', width: 36 },
  { key: 'key', header: 'key', width: 24 },
];

export async function readReview(file = OUT_PATH) {
  const rows = new Map();
  if (!fs.existsSync(file)) return rows;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.getWorksheet('links');
  if (!ws) return rows;
  const head = ws.getRow(1).values.map(v => cellText(v));
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const r = {};
    COLUMNS.forEach(c => { const i = head.indexOf(c.header); r[c.key] = i > 0 ? cellText(row.getCell(i).value).trim() : ''; });
    if (r.key) rows.set(r.key, r);
  });
  return rows;
}

const STATUS_ORDER = ['found', 'check', 'existing', 'retry', 'none', 'collab'];

/** A lock file means the workbook is open in LibreOffice or Excel; writing then would clash with your edits. */
export function workbookLock(file = OUT_PATH) {
  const dir = path.dirname(file), name = path.basename(file);
  return ['.~lock.' + name + '#', '~$' + name].map(n => path.join(dir, n)).find(p => fs.existsSync(p));
}

async function writeReview(rows) {
  const lock = workbookLock();
  if (lock) throw new Error(`${path.relative(ROOT, OUT_PATH)} is open in another program (${path.basename(lock)}). Save and close it, then re-run; finished bands are kept.`);
  // Rows approved on disk since this run started win over what is in memory.
  for (const [k, r] of await readReview()) if (isUserOwned(r)) rows.set(k, r);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('links', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = COLUMNS;
  const sorted = [...rows.values()].sort((a, b) =>
    (STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)) || a.band.localeCompare(b.band, 'el'));
  for (const r of sorted) {
    const row = ws.addRow({ ...r, appearances: Number(r.appearances) || r.appearances });
    if (r.url) row.getCell('url').value = { text: r.url, hyperlink: r.url };
    row.alignment = { vertical: 'top', wrapText: false };
    row.getCell('alternatives').alignment = { vertical: 'top', wrapText: true };
  }
  ws.getRow(1).font = { bold: true };
  ws.autoFilter = { from: 'A1', to: { row: 1, column: COLUMNS.length } };

  const help = wb.addWorksheet('how to');
  [
    'Type y in "approve" for each row whose url is right (paste a better url first if needed); type n, or clear the url, to reject a row. Re-runs never touch y/n or cleared rows.',
    'Then run: npm run links:merge  (shows what would change)  →  npm run links:merge -- --write',
    'status: found = high-confidence match · check = a candidate that needs a look · existing = already linked in events.csv · retry = MusicBrainz was busy, re-run with --redo retry · none = nothing found · collab = shared bill, add a url by hand if wanted',
    'confidence high = exact name and a Greek location (or from your own data); medium = exact name, no location; low = name or place does not fit',
    `tier order (best first): ${TIERS.join(' > ')}`,
    'Re-running npm run links:find keeps approved rows and only looks up bands it has not done yet (--refresh redoes them).',
  ].forEach(t => help.addRow([t]));
  help.getColumn(1).width = 140;

  fs.mkdirSync(OUT_DIR, { recursive: true });
  await wb.xlsx.writeFile(OUT_PATH);
}

// The candidates a review row holds: its url plus the alternatives lines
// ("url  [confidence tier · evidence]"), each with the source it came from.
const SOURCE_OF = [[/^Bandcamp page/, 'bandcamp'], [/^MusicBrainz/, 'musicbrainz'], [/^bands_db/, 'bands_db'], [/^already linked/, 'events.csv'], [/^web search/, 'websearch']];
export function previousCandidates(row) {
  if (!row) return [];
  const out = [];
  if (row.url) out.push({ url: row.url, tier: row.tier || classifyUrl(row.url), confidence: row.confidence || 'low', source: row.source, evidence: row.evidence });
  for (const line of (row.alternatives ?? '').split('\n')) {
    const m = line.match(/^(\S+)\s+\[(high|medium|low) (\w+) · (.*)\]$/);
    if (!m) continue;
    const source = SOURCE_OF.find(([re]) => re.test(m[4]))?.[1] ?? '';
    out.push({ url: m[1], tier: m[3], confidence: m[2], source, evidence: m[4] });
  }
  return out.filter(c => c.tier && c.source);
}

// ── Main ───────────────────────────────────────────────────────────────────
const normUrl = u => u.replace(/\/+$/, '').replace(/^http:/, 'https:').toLowerCase();

async function main() {
  const lock = workbookLock();
  if (lock) { console.error(`✖ ${path.relative(ROOT, OUT_PATH)} is open in another program (${path.basename(lock)}). Save and close it, then re-run.`); process.exit(1); }
  const cfg = compileConfig(JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')));
  const bands = collectBands(parseCSV(fs.readFileSync(CSV_PATH, 'utf8')), cfg, parsePairs);
  const db = await loadBandsDb();
  const review = await readReview();
  const onlyKeys = ONLY && new Set(ONLY.map(cfg.keyOf));

  // Drop rows for bands no longer in events.csv, unless approved.
  for (const [k, r] of review) if (!bands.has(k) && !isUserOwned(r)) review.delete(k);

  const todo = [...bands.values()].filter(b => {
    const prev = review.get(b.key);
    if (isUserOwned(prev)) return false;
    if (onlyKeys) return onlyKeys.has(b.key);
    if (REDO) return REDO.includes(prev?.status);
    return REFRESH || !prev?.status;
  });
  console.log(`[find] ${bands.size} bands · ${db.length} links in bands_db · ${todo.length} to look up${Number.isFinite(LIMIT) ? ` (limit ${LIMIT})` : ''}`);

  let done = 0;
  const counts = {};
  for (const b of todo.slice(0, LIMIT)) {
    const spellings = [...b.names.keys()];
    const band = displayName(b);
    const base = { approve: '', band, appearances: b.appearances, spellings: spellings.join(' / '), key: b.key };

    let result;
    if (b.collab) {
      result = { ...base, status: 'collab', confidence: '', tier: '', url: '', source: '', evidence: 'shared bill: not looked up', alternatives: '' };
    } else {
      const cands = [];
      let mbFailed = false;
      for (const [url, name] of b.existing) cands.push({ url, tier: classifyUrl(url), confidence: 'high', source: 'events.csv', evidence: `already linked as "${name}"` });
      for (const d of db) {
        if (cfg.keyOf(d.name) === b.key || spellings.some(s => sameName(s, d.name)))
          cands.push({ url: d.url, tier: classifyUrl(d.url), confidence: 'high', source: 'bands_db', evidence: `bands_db sheet "${d.sheet}" · "${d.name}"` });
      }
      // Only go online when nothing we already hold is a Bandcamp page.
      const haveBandcamp = rankCandidates(cands).some(c => c.tier === 'bandcamp');
      if (!haveBandcamp) {
        const [bc, mb] = await Promise.all([
          USE_BC ? fromBandcamp(spellings).catch(e => (console.warn(`  bandcamp failed: ${e.message}`), [])) : [],
          USE_MB ? fromMusicBrainz(spellings).catch(e => { mbFailed = true; console.warn(`  musicbrainz failed: ${e.message}`); return []; }) : [],
        ]);
        cands.push(...bc, ...mb);
      }
      // Keep what an earlier run found from a source not asked this time
      // (switched off, or failing), and any web-search suggestion.
      const skipped = new Set(['websearch']);
      if (!USE_MB || mbFailed) skipped.add('musicbrainz');
      if (!USE_BC) skipped.add('bandcamp');
      for (const c of previousCandidates(review.get(b.key))) if (skipped.has(c.source)) cands.push(c);
      const seen = new Set();
      const ranked = rankCandidates(cands).filter(c => !seen.has(normUrl(c.url)) && seen.add(normUrl(c.url)));
      const best = ranked[0];
      // A failed source is only worth a retry when nothing certain was found.
      const status = mbFailed && best?.confidence !== 'high' ? 'retry' : !best ? 'none' : best.source === 'events.csv' ? 'existing' : best.confidence === 'high' ? 'found' : 'check';
      result = {
        ...base, status,
        confidence: best?.confidence ?? '', tier: best?.tier ?? '', url: best?.url ?? '',
        source: best?.source ?? '', evidence: best?.evidence ?? '',
        alternatives: ranked.slice(1, 5).map(c => `${c.url}  [${c.confidence} ${c.tier} · ${c.evidence}]`).join('\n'),
      };
    }
    review.set(b.key, result);
    counts[result.status] = (counts[result.status] ?? 0) + 1;
    done++;
    console.log(`[${done}/${Math.min(todo.length, LIMIT)}] ${band} → ${result.status}${result.url ? ` ${result.confidence} ${result.tier} ${result.url}` : ''}`);
    if (done % 20 === 0) await writeReview(review);
  }

  await writeReview(review);
  const total = {};
  for (const r of review.values()) total[r.status] = (total[r.status] ?? 0) + 1;
  console.log(`\n[find] this run: ${JSON.stringify(counts)}`);
  console.log(`[find] workbook: ${JSON.stringify(total)} → ${path.relative(ROOT, OUT_PATH)}`);
}

function isMain() { return path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url); }
if (isMain()) main().catch(err => { console.error(err); process.exit(1); });
