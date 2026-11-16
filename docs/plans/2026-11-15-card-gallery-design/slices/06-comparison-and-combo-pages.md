# 06: Comparison and combo walkthrough pages

**Mode:** AFK. It is built and checked against hand-written page data and a preview. The author's
visual sign-off happens in ticket 08.

**What to build:** two more page kinds from the same template. A **comparison** page shows a
handful of cards side by side at full size; it is the layout for "compare these" and for card
summaries. A **combo walkthrough** page shows a combo's cards in order beside its steps and
results, as returned by the combo tools. The skill teaches Claude when each kind fits. Details are
in the [design](../../2026-11-15-card-gallery-design.md), under "Goals".

**Blocked by:** 04.

**Status:** ready-for-agent

- [ ] A comparison page shows every requested card at full size, side by side, wrapping to one
      column at phone width. Double-faced cards keep the flip control.
- [ ] A combo page lists the cards in order next to the combo's steps and results. The steps and
      results come only from what the combo tool returned, never from the skill or memory.
- [ ] Each kind is its own page, not a tab on a deck page.
- [ ] The not-found strip and the disclaimer appear on both kinds.
- [ ] The skill picks the page kind from the request ("compare", "summarize", "walk me through
      this combo") and says which kind it used.
