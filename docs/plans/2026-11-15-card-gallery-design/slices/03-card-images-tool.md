# 03: The `card_images` tool — CAP-05 spec and handler

**Mode:** AFK.

**What to build:** Claude passes a list of card names in one tool call. For each card it gets back
local file paths to full-size images of every face, plus the card's mana value and type line.
Images are downloaded once and cached across decks. Names that don't resolve come back as
unresolved, never silently dropped. The CAP-05 spec lands in the same change as the code. Details
are in the [design](../../2026-11-15-card-gallery-design.md), under "The server half".

**Blocked by:** 01 (a no-go there cancels this ticket), 02.

**Status:** done — on ticket/03-card-images

- [x] A CAP-05 block is appended to [MCP-PRD §5](../../../MCP-PRD.md#5-capabilities) under its
      template, and §6, §7 and §9 are updated. It records the image cache as part of the block,
      with no new `D-` decision, and that the tool is plugin-only. Nothing else in the PRD changes.
- [x] Names are trimmed and deduplicated. A list over the cap is rejected with a structured
      `bad_request`. The builder sets the cap so that two 100-card decks plus their cuts fit.
- [x] A ` // ` name is split, and its front face is what gets looked up
      ([MCP-PRD §4.1.2](../../../MCP-PRD.md#412-batch-resolution)).
- [x] Names resolve through the existing batch resolver, at 75 per request on the card lane.
      Misses come back in `unresolved_cards`, and a match with no handle comes back in
      `unhandled`.
- [x] Every face's `display` WebP image (decided after ticket 01; see the design's findings) is
      downloaded through the HTTP module on its own polite lane for the image host, and cached
      by Scryfall ID and face. Each card's `image_status` is returned. A dated addendum to
      [MCP-PRD §4.1.4](../../../MCP-PRD.md#414-card-image-uris) records that the WebP formats
      are now documented as replacements, superseding its "do not model" line. A cached image is never
      downloaded again. Multi-faced cards read images from each face
      ([MCP-PRD §4.1.4](../../../MCP-PRD.md#414-card-image-uris)).
- [x] A failed image download is reported on that face and never drops the card.
- [x] No image URL is ever assembled from a card ID.
- [x] File-system access is injected, so the handler is tested as a plain function
      ([D-03](../../../MCP-PRD.md#d-03--testability-handlers-callable-as-plain-functions)). Tests
      cover a mixed resolved/unresolved batch, a double-faced card, a cache hit, a failed
      download, and the cap.
- [x] The tool is registered. The MCPB manifest test gets one deliberate, named exemption for
      `card_images`, and the drift check still fails for any other mismatch. `dist/` is rebuilt,
      the typecheck is clean, and `npm test` passes.
- [x] A spaced live check is added to `npm run acceptance` and passes with no 429.
- [ ] The plugin version is bumped with `npm run bump-version` in the PR. *Not run: deferred to the
      integration PR to `main` (the local tag set may lag origin).*
