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

**Status:** in progress — AFK half on ticket/04-deck-view; live run pending with the author

- [x] The `card-gallery` skill exists, with its frontmatter quoted so it parses and passes the
      frontmatter-parse test. It carries no card facts
      ([PLUGIN-PRD §3.6](../../../PLUGIN-PRD.md#36-skills-carry-instructions-never-facts)), names
      tools by their bare registered names, and links nothing outside its own folder.
- [x] The skill triggers on explicit requests to see cards. Otherwise Claude may offer the gallery
      in one line, and it never runs after a plain card search. If the Artifact tool or
      `card_images` is unavailable, the skill says so and stops; there is no fallback.
- [ ] Claude reads both of the author's real deck formats into the target structure: the
      quantity-line format with role sections, and the prose category format.
- [ ] One fixed page template ships in the skill folder. Claude writes only the page data, and
      never generates or reads the template's code.
- [ ] Deck view: overlapping stacks grouped by category, with the commander pinned. Each card
      expands to full size on hover or tap, and the expanded card is never clipped.
- [ ] Sorting by type uses the fixed bucket order, and multi-type cards go to their first bucket.
      Sorting by role appears only when roles exist. Sorting by name and by mana value is always
      available. The chosen sort is remembered per viewer, and the page still works without
      storage.
- [ ] Double-faced cards have a flip control that shows the back face.
- [ ] A count check shows the total the source states next to the total shown, and flags any
      mismatch. Unresolved names appear as labeled placeholders and in a visible "not found"
      strip.
- [ ] The page carries the Fan Content disclaimer verbatim
      ([MCP-PRD §3.3](../../../MCP-PRD.md#33-legal-and-terms-of-service)), works at phone width,
      and works in both themes.
- [ ] Re-running on the same deck finds the existing page by title, republishes it in place, and
      uploads only images it doesn't already have.
- [x] A PC-07 block is appended to [PLUGIN-PRD §5](../../../PLUGIN-PRD.md#5-components) under its
      template, and §6, §7 and §9 are updated.
- [ ] The author has looked at a gallery of a real deck and accepted it.
