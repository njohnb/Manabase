# 08: Live check in a real session, and closeout

**Mode:** HITL. The author judges every layout on the live pages, and the `doc-sync` diff is
reviewed before commit.

**What to build:** the gallery is proven in a real Claude Code session on the author's own decks
across every layout, and the binding documents record what was verified. A skill that passes
static checks is not a skill that loads, so loading is checked in a real session.

**Blocked by:** 05, 06, 07.

**Status:** ready-for-agent

- [ ] `manabase:card-gallery` appears in a real session's skill listing.
- [ ] Both of the author's real deck files produce correct deck pages. One of them also produces
      a correct Edits tab, the two decks produce a deck-vs-deck page, and one comparison page and
      one combo page are produced from real tool output. The author accepts each.
- [ ] "Offer, don't fire" is observed: after a deck answer Claude offers the gallery in one line,
      and a plain card search doesn't trigger it.
- [ ] Updating a deck page after an edit keeps its link and uploads no image it already had.
- [ ] [PC-04](../../../PLUGIN-PRD.md#pc-04--card-viewer) gains a dated note saying this route
      supersedes it. [CAP-01](../../../MCP-PRD.md#cap-01--card-search) criterion 15,
      [OQ-13](../../../MCP-PRD.md#oq-13--should-a-card-search-result-carry-image-uris-and-at-what-cost)
      and [PQ-13](../../../PLUGIN-PRD.md#pq-13--what-sets-images-normal-when-the-viewer-is-enabled)
      gain only a dated "consumer superseded" note.
- [ ] The CAP-05 and PC-07 statuses reflect the criteria actually verified. Nothing is marked
      delivered on static checks alone.
- [ ] `doc-sync` is dispatched as the closeout, and its diff is reviewed before commit.
