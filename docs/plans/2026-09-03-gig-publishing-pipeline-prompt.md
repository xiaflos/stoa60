# Prompt: one-form gig publishing pipeline

Paste everything below the line into a fresh Claude Code session started in
`C:\Users\asmol\Desktop\site\stoa60`.

First written 2026-09-03; **refreshed 2026-11-04** against the repo, the FredD
log (`C:\Users\asmol\FredD\11-rlc\projects\stoa60\LOG.md`) and GitHub's docs.
Re-verify anything you are about to depend on.

---

I want to finish a project this repo already has most of the foundations for.
Read this whole brief before touching anything, then start with a design doc,
not code. A direction is proposed below but **not yet approved**.

## The goal

Let a **non-technical** venue collaborator publish an event. They give a poster,
the act names, a short description and a link per act — and from that one
submission:

1. **Calendar entry** on the website
2. **Poster published** — homepage next-gig hero *and* the poster archive
3. **Newsletter** HTML generated, ready to send
4. **Social media post drafted** (Instagram / Facebook — a human posts it)
5. **Fediverse post** via Bridgy Fed — *a later phase, not this one*

Status: 1 and 2 work once a CSV row is committed. 3 works but needs a local
checkout. 4 does not exist and has no spec. 5 is a written plan with no code.

The person doing this edits roughly weekly, has no local tooling, and should
need a few minutes per event.

## Read these first, in this order

| File | Why |
|---|---|
| `docs/plans/2026-04-30-event-editing-workflow-design.md` | The approved current design: constraints, per-gig workflow, out-of-scope list, acceptance criteria. |
| `docs/plans/2026-04-30-event-editing-workflow.md` | The implementation plan that was executed. "CRITICAL CONTEXT" explains the CSV→site wiring. |
| `docs/plans/2026-05-23-mail-fields-in-csv-design.md` | Why email copy lives in the CSV; `mailIntro` / `descriptions` grammar. |
| `docs/plans/2026-05-23-github-login-event-editor-plan.md` | **Shelved** OAuth editor. Closest to the original wish; records why it was dropped. |
| `tools/Fediverse/2026-06-12-fediverse-integration.md` | Phase 5. Unimplemented and partly stale (says Astro v6 and that `site` is unset — both wrong now). |
| FredD log (path above), entries 2026-09-13 → 2026-11-04 | How events were *actually* added for two months. See "What real use taught us". |

## What is already built and working

**The CSV is the single source of truth.** `tools/event-build/events.csv`, 346
rows plus a header (242 gigs, 43 film screenings, plus parties, bar nights,
soundsystems, festivals). One row per event carries everything.

```
date,location,organiser,Title,band_1..band_6,poster_url,links,is_next,mailIntro,descriptions
```

Notes that bite: `Title` holds the **event type** (`gig`, `Screening`, `Bar`,
`Party`…), not a title. Screenings put the film in `band_1` and
`Director · 20:00` in `descriptions`. `poster_url` is a full
`https://raw.githubusercontent.com/xiaflos/stoa60/main/src/assets/images/posters/...`
URL and **may be blank** (a gig announced before its poster). `links` and
`descriptions` are `Act=value|Act=value`; keys must exactly match an act column
in the same row.

**A CSV commit updates the site.** `npm run build` =
`node scripts/csv-to-ts.mjs --ts-only && astro build`. Never hand-edit
`src/data/events.ts`.

**Next-gig hero is data-driven.** `src/components/sections/home/Hero.astro`
uses the `is_next` row, else the soonest upcoming event, else the newest with a
poster. A featured event with no poster shows `Upcoming/pending-poster.jpg`.
The calendar also tags and centres the next gig with a roll-in animation.

**Row-builder page.** `src/pages/admin-helper.astro` — static, no auth,
`noindex`, out of the sitemap. Builds an escaped CSV row with copy-to-clipboard.
Its script is now fully typed (`astro check` → 0 errors as of 2026-11-04).

**Validation.** `scripts/validate-csv.mjs`: date format; if `poster_url` is set
it must be a raw-GitHub posters URL whose file exists; link/description keys
must match an act; at most one `is_next`. CI:
`.github/workflows/validate-csv.yml` (tests + validator). CI does **not** run
`npm run build`.

**Newsletter renderer.** `scripts/build-mail.mjs <YYYY-MM-DD>` → dark-themed
HTML in `tools/event-build/newsletters/`. Eight real outputs exist there now
(May–November 2026). It works reliably; it just needs a local checkout.

## What real use taught us (Sept–Nov 2026)

Every event since September was added **through a Claude session**, not through
`/admin-helper`. The tooling is not yet usable by a non-technical person. The
sessions also surfaced requirements the older plans never covered:

1. **Posters arrive as print files.** One was a 36 MB, 4961×7016 PNG; it was
   compressed to 1473×2083 mozjpeg q82 (~425 KB) by hand. The platform must
   resize and compress automatically, name the file `YYYY-MM-DD_slug.jpg`,
   and pick the season folder (`posters/2026-2027/` etc.) itself.
2. **Information arrives in pieces.** Gig first, poster later, newsletter text
   later still; line-ups change ("TBA second act"); gigs move or get cancelled.
   The platform needs **create, update and cancel** — not one-shot submit.
3. **`is_next` goes stale.** It is set by hand and computed at build time, so it
   lags after every gig until someone moves it and a deploy happens.
4. **Not every event has bands.** Screenings, bar nights and parties need the
   same form with "acts" meaning films, DJs, or nothing.
5. **Large-file limits matter.** GitHub caps browser uploads at 25 MB and issue
   image attachments at 10 MB — the 36 MB PNG fits neither.

## Why there is no OAuth editor

The OAuth editor plan was shelved on 2026-04-30 as over-engineered for ~3
editors working weekly: the hard part is escaping and file handling, not
committing; GitHub can be the editor, the auth and the audit trail. Revisit it
only explicitly and with reasons.

## Proposed direction (2026-11-04 — NOT yet approved)

**A GitHub Issue Form is the editor; a GitHub Action does all the technical
work.** One issue = one event, for its whole life. This keeps every established
decision (CSV as truth, no backend, static site) and matches the original
brief: "anyone with GitHub credentials and access to the project".

Verified against GitHub docs on 2026-11-04: issue forms support `input`,
`textarea`, `dropdown` (with `default` and `multiple`), `checkboxes` and a
dedicated `upload` field (public preview; textareas also accept dragged files).
`required` validation works only on public repos — `xiaflos/stoa60` **is
public**. Templates auto-apply labels. Public-repo attachments are downloadable
without auth.

Sketch:

- **Form** `.github/ISSUE_TEMPLATE/event.yml`, labels in Greek: date (accept
  `19/09/2026` as well as ISO), venue dropdown, event-type dropdown, organiser
  (multi-select), acts 1–6 each with name / link / description (only act 1
  required, and not for bar nights), poster upload (optional — add it later by
  editing the issue), newsletter intro (optional; filled = mail-ready). Editors
  bookmark `https://github.com/xiaflos/stoa60/issues/new?template=event.yml`.
- **Who may publish**: repo is public, so anyone can open an issue. The Action
  acts only for usernames in a committed allowlist (e.g.
  `.github/event-editors.txt`). Editors need a free GitHub account but **no
  write access** to the repo.
- **Action** `.github/workflows/publish-event.yml` on issue opened / edited /
  closed, label `event`, `concurrency` group to serialise. Steps: parse the
  issue body with our own small tested script (no third-party actions);
  download the poster, resize/compress with sharp, commit it to the right season
  folder; upsert the CSV row keyed by a **new `issue` column** (dates change, so
  date isn't a stable key); run `validate-csv`; commit to `main` as the bot;
  Netlify deploys.
- **Reply on the issue**: ✔ published + site link; link to the newsletter;
  the social draft in a copyable block. On failure, a plain-language error and
  nothing committed — the editor fixes the issue and saves again.
- **Cancel** = close the issue as "not planned" → row removed.
- **Next gig becomes automatic**: drop the manual `is_next` (or keep as an
  override) and add a daily scheduled rebuild via a Netlify build hook so the
  hero never goes stale between deploys.
- **Newsletter**: Action runs `build-mail.mjs` and also publishes the email as
  an unlisted page at `stoa60.net/newsletters/<slug>/` so the editor can open it
  in a browser and copy it. That same page later carries h-entry markup for
  Bridgy Fed — **resolving the CSV-vs-Markdown conflict in favour of the CSV**;
  the Fediverse plan's Markdown collection would be dropped.
- **Poster size**: form tells designers "JPG or PNG under 10 MB"; a print PNG
  exported as JPG fits. Decide whether a fallback link field is worth it.

Alternatives considered: a Git-based CMS (Sveltia/Decap — nicest screens, but
forces one-file-per-event and abandons the CSV + Excel pipeline; keep as
fallback if github.com proves too intimidating); a Netlify form + Function (no
GitHub account needed, but it's a backend holding a write token, with its own
upload limits); a Google Form (familiar, large files, but splits the system
across two platforms with tokens in Apps Script).

Phasing: **(1)** form + parser + publish Action + allowlist + auto next-gig →
outputs 1–2; retire `/admin-helper` once it works. **(2)** newsletter in the
Action + web page. **(3)** social draft. **(4)** Fediverse.

## Still open — need the owner's answer

- Is a free GitHub account acceptable for the editors? (The whole proposal
  rests on it.)
- Social draft: 2–3 real past Instagram/Facebook captions to use as the
  template; which platforms; Greek only or Greek + English.
- How the newsletter is actually sent today (which tool, paste HTML or not).
- Publish immediately on submit, or require a second editor's approval label?
- Should CI also run `npm run build`?

## Rules for this repo

- Work directly on `main`. Do **not** create branches or worktrees.
- Do **not** commit, push, or run any git command unless explicitly told to.
- Do **not** start a dev server (`npm run dev` / `astro dev`).
- Verify with the real build and report actual output — never assume success.
- Node ≥ 22.12. Astro 7.3.8, Vite 8.3.5 — after any dependency change confirm
  `npm ls vite` shows a single deduped copy (see `CLAUDE.md`).
- Append an entry to the FredD log after any session that edits files.

## How to start

Write a design doc in `docs/plans/` in the house pattern (goal / constraints /
pieces / out of scope / open risks / acceptance criteria), get it approved, then
write an implementation plan. Phase 5 stays out of scope until 1–4 work.
