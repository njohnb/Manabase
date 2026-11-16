# 07: Deck vs. deck — two-circle Venn comparison

**Mode:** AFK. It is built and checked against hand-written page data and a preview. The author's
visual sign-off happens in ticket 08.

**What to build:** the author asks to compare two decks, and gets a page with a two-circle Venn
diagram at the top showing how many cards are only in deck A, shared, or only in deck B. Clicking
a region filters the card stacks below to that region. The stacks keep every sort option from the
deck view. Details are in the [design](../../2026-11-15-card-gallery-design.md), under "Goals".

**Blocked by:** 04.

**Status:** ready-for-agent

- [ ] The page accepts exactly two decks. The skill refuses a third deck with a clear message
      rather than silently dropping it.
- [ ] The Venn circles show counts, and each deck's name labels its circle. Card images sit in
      stacks below the diagram, never inside the circles.
- [ ] Clicking a region filters the stacks to that region. Clicking it again, or a "show all"
      control, clears the filter. Regions can be reached by keyboard.
- [ ] Matching is by canonical card name, so a `Front // Back` name and its front-face name count
      as the same card. Quantities are compared, and a card with different counts in the two
      decks is shown as shared, with both counts.
- [ ] The stacks offer the same type, role, name and mana-value sorts as the deck view.
- [ ] The diagram is drawn to scale from the theme's color tokens, in both themes and at phone
      width.
