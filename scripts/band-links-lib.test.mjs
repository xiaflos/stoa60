import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normKey, compileConfig, collectBands, displayName, translit, sameName, sameInitials, slugCandidates,
  isGreekLocation, classifyUrl, rankCandidates, splitCsvLine, joinCsvLine, mergeRowLinks, isCollab, isUserOwned,
} from './band-links-lib.mjs';
import { parsePairs } from './csv-to-ts.mjs';

test('normKey folds case, accents, THE, punctuation and Greek/Latin look-alikes', () => {
  assert.equal(normKey('Baby Cult'), normKey('BABY CULT'));
  assert.equal(normKey('THIN BASTARDS'), normKey('THE THIN BASTARDS'));
  assert.equal(normKey('OTOΜΠΡΙΤΣΙ ΜΟΤΟΡΙ'), normKey('ΟΤΟΜΠΡΙΤΣΙ ΜΟΤΟΡΙ'));
  assert.equal(normKey('ΑΧΕΟΝ'), normKey('AXEON'));
  assert.equal(normKey('~~Sister~~'), normKey('Sister'));
  assert.equal(normKey('Πρώτο'), normKey('ΠΡΩΤΟ'));
  assert.notEqual(normKey('THEIR METHLAB'), normKey('IR METHLAB'));
});

test('aliases and skip list', () => {
  const cfg = compileConfig({ aliases: { 'DEATH GRIVE': 'DEATH DRIVE' }, skip: ['\\bPARTY\\b', '^TBA$'] });
  assert.equal(cfg.keyOf('Death Grive'), cfg.keyOf('DEATH DRIVE'));
  assert.ok(cfg.isSkipped('PARTY ΞΕΝΙΑ'));
  assert.ok(cfg.isSkipped('TBA'));
  assert.ok(!cfg.isSkipped('PARTYGOERS'));
});

test('collectBands merges spellings, skips screenings, keeps existing links', () => {
  const cfg = compileConfig({ skip: ['^TBA$'] });
  const rows = [
    { Title: 'gig', band_1: 'BABY CULT', band_2: 'TBA', links: 'BABY CULT=https://babycult.bandcamp.com/' },
    { Title: 'gig', band_1: 'Baby Cult', band_2: 'AEON x RAY', links: '' },
    { Title: 'gig', band_1: 'BABY CULT', links: '' },
    { Title: 'Screening', band_1: 'Wings of Desire', links: '' },
  ];
  const bands = collectBands(rows, cfg, parsePairs);
  assert.equal(bands.size, 2);
  const bc = bands.get(normKey('baby cult'));
  assert.equal(bc.appearances, 3);
  assert.equal(displayName(bc), 'BABY CULT');
  assert.deepEqual([...bc.existing.keys()], ['https://babycult.bandcamp.com/']);
  assert.ok(bands.get(normKey('AEON x RAY')).collab);
  assert.ok(isCollab('BLACK SPIRIT X ACE'));
  assert.ok(!isCollab('MX'));
});

test('translit and sameName handle Greek names and Latin spellings of them', () => {
  assert.equal(translit('ΑΔΑΕΙΣ'), 'adaeis');
  assert.equal(translit('ΟΤΟΜΠΡΙΤΣΙ', true), 'otobritsi');
  assert.ok(sameName('ΟΤΟΜΠΡΙΤΣΙ ΜΟΤΟΡΙ', 'Otobritsi Motori'));
  assert.ok(sameName('THE THIN BASTARDS', 'Thin Bastards'));
  assert.ok(sameName('Humachines', 'HUMACHINES'));
  assert.ok(!sameName('ACE', 'Aces'));
});

test('sameInitials matches an acronym to the full name, either way round', () => {
  assert.ok(sameInitials('ANFS', 'Abstract Nostalgic Fractals Systems'));
  assert.ok(sameInitials('Abstract Nostalgic Fractals Systems', 'ANFS'));
  assert.ok(!sameInitials('ACE', 'Aces High'));
  assert.ok(!sameInitials('Humachines', 'Humachines'));
});

test('slugCandidates', () => {
  assert.deepEqual(slugCandidates('Humachines').slice(0, 4), ['humachines', 'humachinesband', 'humachinesgr', 'humachinesgreece']);
  assert.ok(slugCandidates('THE DEPRESSANTS').includes('thedepressants'));
  assert.ok(slugCandidates('ΟΤΟΜΠΡΙΤΣΙ ΜΟΤΟΡΙ').includes('otobritsimotori'));
  assert.ok(slugCandidates('ΟΤΟΜΠΡΙΤΣΙ ΜΟΤΟΡΙ').length <= 14);
  assert.ok(slugCandidates('HAND & LEG').includes('handandleggreece'));
});

test('isGreekLocation', () => {
  assert.ok(isGreekLocation('Heraklion, Greece'));
  assert.ok(isGreekLocation('Αθήνα'));
  assert.ok(!isGreekLocation('Portland, Oregon'));
  assert.ok(!isGreekLocation('Athens, Georgia'));
  assert.ok(!isGreekLocation('Athens, Ohio'));
  assert.ok(isGreekLocation('Athens'));
  assert.ok(!isGreekLocation(''));
});

test('classifyUrl follows the requested tier order', () => {
  assert.equal(classifyUrl('https://x.bandcamp.com/album/y'), 'bandcamp');
  assert.equal(classifyUrl('https://soundcloud.com/x'), 'soundcloud');
  assert.equal(classifyUrl('https://youtu.be/abc'), 'youtube');
  assert.equal(classifyUrl('https://open.spotify.com/artist/1'), 'music');
  assert.equal(classifyUrl('https://open.qobuz.com/artist/1'), 'music');
  assert.equal(classifyUrl('https://www.facebook.com/x'), 'social');
  assert.equal(classifyUrl('https://band.gr/'), 'site');
  assert.equal(classifyUrl('https://www.discogs.com/artist/1'), null);
  assert.equal(classifyUrl('not a url'), null);
});

test('rankCandidates: confidence first, then tier', () => {
  const r = rankCandidates([
    { url: 'https://fb.com/x', tier: 'social', confidence: 'high' },
    { url: 'https://x.bandcamp.com/', tier: 'bandcamp', confidence: 'low' },
    { url: 'https://soundcloud.com/x', tier: 'soundcloud', confidence: 'high' },
    { url: 'javascript:alert(1)', tier: 'site', confidence: 'high' },
  ]);
  assert.deepEqual(r.map(c => c.tier), ['soundcloud', 'social', 'bandcamp']);
});

test('CSV lines round-trip, including quotes and commas', () => {
  for (const line of ['a,b,,c', '"x, y",z', '"say ""hi""",2', '2027-01-31,underground,"stoa60, ba2037",gig']) {
    assert.equal(joinCsvLine(splitCsvLine(line)), line);
  }
});

test('mergeRowLinks adds missing links, keeps existing, reports conflicts', () => {
  const keyOf = normKey;
  const approved = new Map([[normKey('AAA'), 'https://aaa.bandcamp.com/'], [normKey('BBB'), 'https://bbb.bandcamp.com/']]);
  const r = mergeRowLinks('BBB=https://old.example/', ['~~AAA~~', 'BBB', 'CCC'], keyOf, approved);
  assert.equal(r.links, 'BBB=https://old.example/|AAA=https://aaa.bandcamp.com/');
  assert.equal(r.added.length, 1);
  assert.equal(r.conflicts.length, 1);
  const r2 = mergeRowLinks('BBB=https://old.example/', ['BBB'], keyOf, approved, { replace: true });
  assert.equal(r2.links, 'BBB=https://bbb.bandcamp.com/');
  assert.equal(mergeRowLinks('', ['CCC'], keyOf, approved).links, '');
});

test('skip patterns ignore accents (Πρώτο Πάρτυ is an event, not a band)', () => {
  const cfg = compileConfig({ skip: ['ΠΑΡΤΥ'] });
  assert.ok(cfg.isSkipped('Πρώτο Πάρτυ'));
  assert.ok(!cfg.isSkipped('Πρώτο'));
});

test('isUserOwned: approved, rejected or url cleared by hand', () => {
  assert.ok(isUserOwned({ approve: 'y', source: 'bandcamp', url: 'https://a.bandcamp.com/' }));
  assert.ok(isUserOwned({ approve: 'n', source: 'bandcamp', url: 'https://a.bandcamp.com/' }));
  assert.ok(isUserOwned({ approve: '', source: 'bandcamp', url: '' }));
  assert.ok(!isUserOwned({ approve: '', source: 'bandcamp', url: 'https://a.bandcamp.com/' }));
  assert.ok(!isUserOwned({ approve: '', source: '', url: '' }));
  assert.ok(!isUserOwned(undefined));
});
