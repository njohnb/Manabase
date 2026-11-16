# 06: Comparison and combo walkthrough pages

**Mode:** AFK. It is built and checked against hand-written page data and a preview. The author's
visual sign-off happens in ticket 08.

**What to build:** two more page kinds from the same template. A **comparison** page shows a
handful of cards side by side at full size; it is the layout for "compare these" and for card
summaries. A **combo walkthrough** page shows a combo's cards in order beside its steps and
results, as returned by the combo tools. The skill teaches Claude when each kind fits. Details are
in the [design](../../2026-11-15-card-gallery-design.md), under "Goals".

**Blocked by:** 04.

**Status:** done — on ticket/06-compare-combo

- [ ] A comparison page shows every requested card at full size, side by side, wrapping to one
      column at phone width. Double-faced cards keep the flip control.
- [x] A combo page lists the cards in order next to the combo's steps and results. The steps and
      results come only from what the combo tool returned, never from the skill or memory.
- [x] Each kind is its own page, not a tab on a deck page.
- [ ] The not-found strip and the disclaimer appear on both kinds.
- [x] The skill picks the page kind from the request ("compare", "summarize", "walk me through
      this combo") and says which kind it used.

**2026-11-15, as built.** `schema` stays `1`; `kind: "compare"` adds a `compare` object and
`kind: "combo"` a `combo` object copied from one combo tool answer
([data-schema.md](../../../../skills/card-gallery/data-schema.md)). Fixtures
`compare-data.json` and `combo-data.json` under `tests/fixtures/card-gallery/` validate in
[tests/card-gallery.test.ts](../../../../tests/card-gallery.test.ts); the combo fixture's steps,
results and card order are asserted equal to the captured Commander Spellbook variant
`218-1295-1368-3734--39` in `tests/fixtures/spellbook/variants-page2.json`. Criterion 2 is ticked
on that test plus the skill's copy-word-for-word rule; 3 because neither kind carries `decks` (a
red test) and each renders through its own function; 5 on the skill's page-kind table. **1 and 4
are built and not seen:** the comparison grid and the not-found strip and footer render for every
kind by construction, but no page of either kind has been rendered in a browser — that is ticket
08's visual sign-off. `npm test` 565/565, 135 suites; typecheck clean; `lint:docs` OK; no `src/`
change, so `dist/` is unchanged.
