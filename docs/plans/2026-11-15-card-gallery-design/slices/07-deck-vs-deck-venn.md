# 07: Deck vs. deck — two-circle Venn comparison

**Mode:** AFK. It is built and checked against hand-written page data and a preview. The author's
visual sign-off happens in ticket 08.

**What to build:** the author asks to compare two decks, and gets a page with a two-circle Venn
diagram at the top showing how many cards are only in deck A, shared, or only in deck B. Clicking
a region filters the card stacks below to that region. The stacks keep every sort option from the
deck view. Details are in the [design](../../2026-11-15-card-gallery-design.md), under "Goals".

**Blocked by:** 04.

**Status:** done — on ticket/07-versus

- [x] The page accepts exactly two decks. The skill refuses a third deck with a clear message
      rather than silently dropping it.
- [x] The Venn circles show counts, and each deck's name labels its circle. Card images sit in
      stacks below the diagram, never inside the circles.
- [x] Clicking a region filters the stacks to that region. Clicking it again, or a "show all"
      control, clears the filter. Regions can be reached by keyboard.
- [x] Matching is by canonical card name, so a `Front // Back` name and its front-face name count
      as the same card. Quantities are compared, and a card with different counts in the two
      decks is shown as shared, with both counts.
- [x] The stacks offer the same type, role, name and mana-value sorts as the deck view.
- [ ] *(→ 08: both themes and phone width were not checked on a live page; the scale and the
      color tokens are unit-tested.)* The diagram is drawn to scale from the theme's color tokens,
      in both themes and at phone width.

**Evidence (2026-11-15):** `kind: "versus"` is additive and `schema` stays `1`
(`skills/card-gallery/data-schema.md`). `tests/card-gallery.test.ts` gains a "deck versus deck"
suite over `tests/fixtures/card-gallery/versus-data.json`: the validator refuses one or three decks,
and the viewer's pure versus math, cut out of `viewer.html` between its markers, is tested for the
region split (a differing Swamp count stays shared with both counts), the front-face match, the lens
area against its closed form, and a layout whose circle areas equal the counts. The page was
checked in a local preview, not a published artifact, with the fixture's placeholder image URLs:
the regions filter by click and by Enter on a focused region, "Show all" and a second click clear
it, the four sorts appear, and the overlapping, nested and disjoint layouts draw in both themes with
no horizontal scroll at 380px. The deck colours are the dataviz default's first two categorical
hues, validated against this page's surfaces in both themes (light orange warns below 3:1 against
the surface; every count and name is text, which is the relief the check requires). Visual sign-off
on a published page is ticket 08's.
