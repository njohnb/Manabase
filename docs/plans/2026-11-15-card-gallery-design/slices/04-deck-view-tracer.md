# 04: Tracer bullet — "show me this deck" produces a gallery page

**Mode:** HITL. Publishing asks the author to approve the uploads, and the author judges the live
page.

**What to build:** the author points Claude at a deck (a local file or a pasted list) and asks to
see it. Claude reads the deck whatever its format, calls `card_images`, uploads any images the
page doesn't already have, and publishes a private gallery page in the deck view. Asking again
after a change updates the same page at the same link. This is the first path that runs through
skill, tool, template and artifact, and every later layout builds on it. Details are in the
[design](../../2026-11-15-card-gallery-design.md), under "The plugin half".

**Blocked by:** 03.

**Status:** done — 2026-11-15, accepted by the author on a live gallery of the Falthis & Tana
deck. Criteria left unticked were not exercised by that deck and move to ticket 08, which runs
both real decks.

- [ ] *(→ 08: "no card facts" still needs a review by a reader with no authoring context; the rest
      of this box holds.)* The `card-gallery` skill exists, with its frontmatter quoted so it parses and passes the
      frontmatter-parse test. It carries no card facts
      ([PLUGIN-PRD §3.6](../../../PLUGIN-PRD.md#36-skills-carry-instructions-never-facts)), names
      tools by their bare registered names, and links nothing outside its own folder.
- [x] The skill triggers on explicit requests to see cards. Otherwise Claude may offer the gallery
      in one line, and it never runs after a plain card search. If the Artifact tool or
      `card_images` is unavailable, the skill says so and stops; there is no fallback.
- [ ] *(→ 08: only the quantity-line deck was run live.)* Claude reads both of the author's real
      deck formats into the target structure: the quantity-line format with role sections, and
      the prose category format.
- [x] One fixed page template ships in the skill folder. Claude writes only the page data, and
      never generates or edits the template's code. *(Amended: the Artifact tool requires reading
      a file Claude did not write before publishing it, so "never reads" could not hold.)*
- [x] Deck view: overlapping stacks grouped by category, with the commander pinned. Each card
      expands to full size on hover or tap, and the expanded card is never clipped.
- [x] Sorting by type uses the fixed bucket order, and multi-type cards go to their first bucket.
      Sorting by role appears only when roles exist. Sorting by name and by mana value is always
      available. The chosen sort is remembered per viewer, and the page still works without
      storage.
- [ ] *(→ 08: the live deck has no double-faced card.)* Double-faced cards have a flip control that
      shows the back face.
- [x] *(The count check was verified live, 100 = 100. The not-found strip is unit-tested only,
      because every name in the live deck resolved.)* A count check shows the total the source states next to the total shown, and flags any
      mismatch. Unresolved names appear as labeled placeholders and in a visible "not found"
      strip.
- [ ] *(→ 08: phone width and both themes. The disclaimer was verified; phone width and both
      themes rest on the template's tokens and were not checked by the author.)* The page carries the Fan Content disclaimer
      verbatim
      ([MCP-PRD §3.3](../../../MCP-PRD.md#33-legal-and-terms-of-service)), works at phone width,
      and works in both themes.
- [ ] *(→ 08: the page was republished in place seven times, but never by a fresh run finding it
      by title, and the sha256 skip was never exercised.)* Re-running on the same deck finds the existing page by title, republishes it in place, and
      uploads only images it doesn't already have.
- [x] A PC-07 block is appended to [PLUGIN-PRD §5](../../../PLUGIN-PRD.md#5-components) under its
      template, and §6, §7 and §9 are updated.
- [x] The author has looked at a gallery of a real deck and accepted it.

**Added during the live run, at the author's request.** All of these are template changes; none
needed a tool change.

- Hovering a card in a pile slides the cards below it down, so the hovered card shows whole and the
  rest of the pile stays visible.
- Cards use the plain pointer cursor, not a zoom cursor.
- A stats strip: a mana-curve bar chart (clicking a bar regroups the piles by mana value and jumps
  to that pile), the average mana value of nonland cards, lands versus spells, type counts and role
  counts.
- The group-by control sits between the command zone and the piles.
- **Drag to a deck builder:** a dragged card carries its Scryfall link, built from the
  `scryfall_id` now in `data.json`, so Archidekt accepts the drop. The author verified this. The
  page never loads that link. *(Superseded 2026-11-15 by the code review, author decision Q22(a):
  a dragged card now carries the face's own Scryfall `display` URI, the `uri` the card images
  tool returns, and `scryfall_id` left `data.json`. Archidekt has not been re-checked with it; →
  08.)*
- Skill fixes: the artifact `list` call takes `limit: 200`, and staging folders get short names,
  because every upload result repeats each file's full path.
