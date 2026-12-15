// Every band that has played, once each, A→Ω, with a link where events.csv has one.
// Shown on the posters page under the "Bands" tab.
//
// Same rules as `npm run links:find`: films and plays are not bands, event names
// in tools/band-links/aliases.json "skip" are left out, and spelling variants
// count as one band (shown in its most used spelling, never one listed as a
// typo under "aliases"). A band only ever struck through (cancelled) is left out.
import { events } from "./events.ts";
import { compileConfig, cellName, normKey, SAFE_URL } from "../../scripts/band-links-lib.mjs";
import bandConfig from "../../tools/band-links/aliases.json";

export interface BandListEntry { name: string; href?: string; }

const NON_BAND_TYPES = new Set(["screening", "theatre"]);
const cfg = compileConfig(bandConfig);
const typoKeys = new Set(Object.keys(bandConfig.aliases ?? {}).map(normKey));

interface Collected { names: Map<string, number>; links: Map<string, string>; }
const byKey = new Map<string, Collected>();

for (const e of events) {
    if (NON_BAND_TYPES.has(e.eventType.trim().toLowerCase())) continue;
    for (const raw of e.bands) {
        const name = cellName(raw);
        if (!name || cfg.isSkipped(name) || e.struck?.includes(name)) continue;
        const key = cfg.keyOf(name);
        if (!key) continue;
        let b = byKey.get(key);
        if (!b) byKey.set(key, b = { names: new Map(), links: new Map() });
        b.names.set(name, (b.names.get(name) ?? 0) + 1);
        const link = e.bandLinks?.[name];
        if (link && SAFE_URL.test(link) && !b.links.has(name)) b.links.set(name, link);
    }
}

export const bandList: BandListEntry[] = [...byKey.values()]
    .map(b => {
        // Most used spelling that is not a known typo; its own link first, else any spelling's link.
        const spellings = [...b.names.entries()];
        const proper = spellings.filter(([n]) => !typoKeys.has(normKey(n)));
        const name = (proper.length ? proper : spellings).reduce((best, cur) => cur[1] > best[1] ? cur : best)[0];
        const href = b.links.get(name) ?? b.links.values().next().value;
        return { name, href };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "el", { sensitivity: "base", numeric: true }));
