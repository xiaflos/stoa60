# Calendar: pinned year column

Date: 2026-12-13 · Status: built · File: `src/components/sections/home/Hero.astro`

## Problem
Each month in the home-page calendar opens with a heading ("ΔΕΚΕΜΒΡΙΟΣ 2026")
that had a border underneath. A hovered gig row glows with a ring above and
below it; on the first row of a month the top glow line landed on the
heading's underline, and the two lines coincided.

## Design (as built)
- **Month headings stay**, exactly as before ("ΔΕΚΕΜΒΡΙΟΣ 2026"), but with
  no underline. That alone removes the double line.
- **Year column is the scrollbar.** The native scrollbar is hidden
  (`scrollbar-width: none` / `::-webkit-scrollbar { display: none }`); wheel,
  touch and keyboard scrolling are unaffected. The column (2.25rem wide)
  holds every year from the first event to the last in equal cells,
  horizontal 11px labels written `’15 … ’27`, between the up/down arrows at
  the right edge. It sits outside the scroll box (so the scroll fades don't
  touch it), laid over the box's right padding (`pr-12`). `aria-hidden` and pointer-only: the list still
  scrolls by keyboard and the headings carry the year.
  - **Drag the band** (the thumb) to scroll. Inverse of the fill mapping:
    the band's centre in a year cell at some fraction scrolls the list so
    its middle line sits that far through the year's rows. Every year gets
    equal space, so few-gig years move slowly and busy ones quickly.
  - **Press outside the band** to jump (smooth scroll) to that year's first
    month heading. Pressing the column also cancels the load roll.
  - `touch-action: none` on the column, so dragging it on a phone doesn't
    scroll the page.
- **Fill.** "Current" is the year of the month group under the calendar's
  vertical middle (where the next gig rests after the load roll). A pale
  band, one cell tall, sits at `index + fraction − 0.5` cells, where
  `fraction` is how far the middle line is through that year's rows — so it
  glides across cell boundaries. The current cell's label turns bright.
  With `prefers-reduced-motion` the band snaps to the cell.
- **Unchanged:** load roll, row hover glow, poster lightbox, scroll fades
  and arrows.

## Tried and dropped
A second pinned column with the 12 months of the current year (and removing
the month headings). It didn't read well in the browser and was removed.

## Verification
`npm run build` and `npx astro check` (the component has an inline script).
