// scripts/band-links-lib.mjs
// Pure helpers shared by find-band-links.mjs and merge-band-links.mjs
// (no network, no fs) so they can be unit-tested.

// ── Band names ─────────────────────────────────────────────────────────────

const STRUCK = /^~~(.+)~~$/;
export const BAND_COLS = ['band_1', 'band_2', 'band_3', 'band_4', 'band_5', 'band_6'];

/** Plain band name of a CSV cell (~~Name~~ → Name), as used for link keys. */
export function cellName(raw) {
  const s = (raw ?? '').trim();
  const m = s.match(STRUCK);
  return m ? m[1].trim() : s;
}

// Greek capitals that look like Latin ones, so "OTOΜΠΡΙΤΣΙ" (Latin O, T)
// and "ΟΤΟΜΠΡΙΤΣΙ" (Greek Ο, Τ) get the same key.
const HOMOGLYPH = { Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X' };

function stripAccents(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
}

/** Matching key for one band: case, accents, "THE ", punctuation and Greek/Latin look-alikes ignored. */
export function normKey(raw) {
  let s = stripAccents(cellName(raw)).toUpperCase().trim();
  s = s.replace(/^THE\s+/, '').replace(/&/g, 'AND');
  s = [...s].map(ch => HOMOGLYPH[ch] ?? ch).join('');
  return s.replace(/[^A-Z0-9Α-Ω]/g, '');
}

/** A collaboration cell ("AEON x RAY") names two acts; it is not looked up. */
export function isCollab(name) {
  return /\s[x×]\s/i.test(name);
}

export function compileConfig(cfg = {}) {
  const aliasByKey = new Map(Object.entries(cfg.aliases ?? {}).map(([from, to]) => [normKey(from), normKey(to)]));
  const skip = (cfg.skip ?? []).map(r => new RegExp(r, 'i'));
  return {
    keyOf: name => { const k = normKey(name); return aliasByKey.get(k) ?? k; },
    isSkipped: name => skip.some(re => re.test(name) || re.test(stripAccents(name))),
  };
}

// Rows whose "band" cells are films or plays, not bands.
const NON_BAND_TYPES = new Set(['screening', 'theatre']);

/**
 * Every distinct band in the events, keyed by keyOf().
 * → Map key → { key, names: Map(spelling → count), appearances, collab, existing: Map(url → spelling) }
 */
export function collectBands(rows, cfg, parsePairs) {
  const bands = new Map();
  for (const row of rows) {
    if (NON_BAND_TYPES.has((row.Title ?? '').trim().toLowerCase())) continue;
    const links = parsePairs(row.links ?? '');
    for (const col of BAND_COLS) {
      const name = cellName(row[col]);
      if (!name || cfg.isSkipped(name)) continue;
      const key = cfg.keyOf(name);
      if (!key) continue;
      let b = bands.get(key);
      if (!b) bands.set(key, b = { key, names: new Map(), appearances: 0, collab: isCollab(name), existing: new Map() });
      b.names.set(name, (b.names.get(name) ?? 0) + 1);
      b.appearances++;
      if (links[name]) b.existing.set(links[name], name);
    }
  }
  return bands;
}

/** Most used spelling (first seen wins a tie). */
export function displayName(band) {
  let best = '', n = -1;
  for (const [name, c] of band.names) if (c > n) { best = name; n = c; }
  return best;
}

/** A row you decided: approved (y), rejected (n), or its url cleared by hand. The finder never rewrites it. */
export function isUserOwned(row) {
  return !!row && (!!String(row.approve ?? '').trim() || (!!row.source && !row.url));
}

// ── Transliteration & name comparison ──────────────────────────────────────

const GR = { α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o' };
const DIGRAPHS = [['ου', 'ou', 'u'], ['μπ', 'mp', 'b'], ['ντ', 'nt', 'd'], ['γκ', 'gk', 'g'], ['γγ', 'ng', 'ng'], ['αι', 'ai', 'e'], ['ει', 'ei', 'i'], ['οι', 'oi', 'i']];

/** Greek → Latin. alt=true uses the phonetic spellings bands often pick (μπ→b, ου→u). */
export function translit(s, alt = false) {
  let t = stripAccents(String(s)).toLowerCase();
  for (const [gr, a, b] of DIGRAPHS) t = t.split(gr).join(alt ? b : a);
  return [...t].map(ch => GR[ch] ?? ch).join('');
}

/** Lowercase Latin letters and digits only, leading "the " dropped. */
export function looseName(s, alt = false) {
  return translit(cellName(s), alt).replace(/^the\s+/, '').replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
}

/** Same band name, allowing case, accents, punctuation, "The" and Greek/Latin spelling. */
export function sameName(a, b) {
  const as = new Set([looseName(a), looseName(a, true)]);
  return [looseName(b), looseName(b, true)].some(x => x && as.has(x));
}

/** "ANFS" ↔ "Abstract Nostalgic Fractals Systems": a short name that is the other's initials. */
export function sameInitials(a, b) {
  const initials = s => translit(cellName(s)).split(/[^a-z0-9]+/).filter(Boolean).map(w => w[0]).join('');
  const short = (x, y) => { const l = looseName(x); return l.length >= 2 && l.length <= 6 && initials(y).length >= 2 && l === initials(y); };
  return short(a, b) || short(b, a);
}

/** Bandcamp subdomains worth probing for a band name, most likely first. */
export function slugCandidates(name, max = 14) {
  const hadThe = /^the\s/i.test(cellName(name).trim());
  const out = [];
  for (const base of new Set([looseName(name), looseName(name, true)])) {
    if (base.length < 2) continue;
    out.push(base);
    if (hadThe) out.push('the' + base);
    // Suffixes bands add when the plain name is taken.
    for (const suffix of ['band', 'gr', 'greece', 'crete', 'athens', 'official', 'music']) out.push(base + suffix);
  }
  return [...new Set(out)].filter(s => s.length <= 63).slice(0, max);
}

// ── Locations ──────────────────────────────────────────────────────────────

const GREEK_PLACES = /\b(greece|hellas|grece|griechenland|crete|kriti|heraklion|iraklion|iraklio|chania|hania|rethymno|rethymnon|agios nikolaos|athens|athina|thessaloniki|salonica|patras|patra|volos|larissa|ioannina|kalamata|corfu|kerkyra|rhodes|chios|lesvos|mytilene|syros|serres|kavala|drama|xanthi|komotini|alexandroupoli|kozani|trikala|lamia|chalkida|piraeus|peiraias)\b/i;

// Same-named places elsewhere (Athens GA/OH/TN, Corfu NY, Ithaca NY) are not Greece.
const NOT_GREECE = /\b(georgia|ohio|tennessee|alabama|texas|new york|ny|ga|oh|usa|united states|canada|ontario)\b/i;

/** A band bio written in Greek or naming a Greek place. */
export function mentionsGreece(text) {
  return !!text && (/[\u0370-\u03ff]{3}/.test(text) || GREEK_PLACES.test(text));
}

export function isGreekLocation(s) {
  if (!s || NOT_GREECE.test(s)) return false;
  return /[\u0370-\u03ff]/.test(s) || GREEK_PLACES.test(s);
}

// ── URLs ───────────────────────────────────────────────────────────────────

// Order the user asked for: Bandcamp, own site, SoundCloud, YouTube, other
// music platforms, then social media as a last resort.
export const TIERS = ['bandcamp', 'site', 'soundcloud', 'youtube', 'music', 'social'];
const MUSIC_HOSTS = /(^|\.)(spotify\.com|music\.apple\.com|deezer\.com|tidal\.com|qobuz\.com|mixcloud\.com|audiomack\.com|reverbnation\.com|archive\.org|linktr\.ee|bandlink\.|songwhip\.com|hearthis\.at|soundclick\.com|jamendo\.com|music\.youtube\.com)$/i;
const SOCIAL_HOSTS = /(^|\.)(facebook\.com|fb\.com|instagram\.com|twitter\.com|x\.com|tiktok\.com|threads\.net|vk\.com|mastodon\.social|bsky\.app)$/i;
const INFO_HOSTS = /(^|\.)(discogs\.com|wikidata\.org|wikipedia\.org|last\.fm|musicbrainz\.org|myspace\.com|allmusic\.com|setlist\.fm|songkick\.com|bandsintown\.com|metal-archives\.com|rateyourmusic\.com|imdb\.com|genius\.com)$/i;

export const SAFE_URL = /^https?:\/\/[^\s"'<>|]+$/i;

/** Tier of a URL, or null when it is not a page that plays the band's music (Discogs, Wikipedia…). */
export function classifyUrl(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase().replace(/^(www|m|mobile)\./, ''); } catch { return null; }
  if (host === 'music.youtube.com') return 'music';
  if (/(^|\.)bandcamp\.com$/.test(host)) return 'bandcamp';
  if (/(^|\.)soundcloud\.com$/.test(host)) return 'soundcloud';
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return 'youtube';
  if (MUSIC_HOSTS.test(host)) return 'music';
  if (SOCIAL_HOSTS.test(host)) return 'social';
  if (INFO_HOSTS.test(host)) return null;
  return 'site';
}

const CONF = { high: 0, medium: 1, low: 2 };

/** Best candidate: most confident first, then the user's tier order. */
export function rankCandidates(cands) {
  return [...cands]
    .filter(c => c.tier && SAFE_URL.test(c.url))
    .sort((a, b) => (CONF[a.confidence] - CONF[b.confidence]) || (TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier)));
}

// ── CSV lines (one record per line in events.csv) ──────────────────────────

/** Split one CSV line, honouring quotes and "" escapes. */
export function splitCsvLine(line) {
  const out = []; let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Same quoting rule as csv-to-ts.mjs, so rewritten lines match the rest of the file. */
export function csvField(v) {
  const s = String(v ?? '');
  return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
}

export function joinCsvLine(fields) {
  return fields.map(csvField).join(',');
}

// ── Merging approved links into one row ────────────────────────────────────

/**
 * Add approved links for the row's bands to its `links` value ("Name=url|Name=url").
 * Existing pairs are kept as they are; a different approved URL for a band that
 * already has one is reported as a conflict and only applied when replace=true.
 */
export function mergeRowLinks(linksRaw, bandCells, keyOf, approved, { replace = false } = {}) {
  const pairs = [];
  for (const part of (linksRaw ?? '').split('|')) {
    const i = part.indexOf('=');
    if (i > 0) pairs.push([part.slice(0, i).trim(), part.slice(i + 1).trim()]);
  }
  const added = [], conflicts = [];
  for (const cell of bandCells) {
    const name = cellName(cell);
    if (!name) continue;
    const url = approved.get(keyOf(name));
    if (!url) continue;
    const at = pairs.findIndex(([k]) => k === name);
    if (at === -1) { pairs.push([name, url]); added.push({ name, url }); }
    else if (pairs[at][1] !== url) {
      conflicts.push({ name, current: pairs[at][1], approved: url });
      if (replace) { pairs[at][1] = url; added.push({ name, url, replaced: true }); }
    }
  }
  return { links: pairs.map(([k, v]) => `${k}=${v}`).join('|'), added, conflicts };
}
