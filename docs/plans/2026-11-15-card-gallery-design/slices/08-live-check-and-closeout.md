# 08: Live check in a real session, and closeout

**Mode:** HITL. The author judges every layout on the live pages, and the `doc-sync` diff is
reviewed before commit.

**What to build:** the gallery is proven in a real Claude Code session on the author's own decks
across every layout, and the binding documents record what was verified. A skill that passes
static checks is not a skill that loads, so loading is checked in a real session.

**Blocked by:** 05, 06, 07.

**Status:** in progress — live layouts accepted 2026-11-16; installed-session checks and closeout
pending.

- [x] `manabase:card-gallery` appears in a real session's skill listing. *(2026-11-16: a fresh
      session started with `claude --plugin-dir .` on `feat/card-gallery`; the author saw it in
      the listing. In the same session "show me Decks/Falthis-Tana-Deathtouch-Trample.txt as a
      gallery" ran end to end through the real MCP `card_images` tool and the author confirmed
      it worked.)*
- [x] Both of the author's real deck files produce correct deck pages. One of them also produces
      a correct Edits tab, the two decks produce a deck-vs-deck page, and one comparison page and
      one combo page are produced from real tool output. The author accepts each. *(2026-11-16:
      Falthis & Tana — quantity-line file, Edits tab with all four passes; Fire Lord Azula —
      prose-category file, all 63 nonland roles matched and 35 land lines given the Lands role;
      Falthis vs Azula — 78 / 9 / 90, regions, sorts and dark mode checked by the author;
      comparison of three cards; combo `2577-4050` from a live `combo_search`. The author accepted
      every page. Phone width was not checked by the author on any page. The pages
      were built by running the skill's steps through `card_images` called as a function from
      the branch, since the installed plugin predates the tool — the installed-session check is
      the first criterion's.)*
- [ ] "Offer, don't fire" is observed: after a deck answer Claude offers the gallery in one line,
      and a plain card search doesn't trigger it. *(2026-11-16, partial: a plain card search did
      not trigger it, and a deck question ("is the land count right in …Azula…?") did not fire it
      — both verified in the same installed session. **The one-line offer was not observed**: the
      deck answer made none. Never firing is met; offering is not. The author asked for the offer;
      `64341f0` moves it into the deck-ratios and combo skills' bodies, since the gallery skill's
      own body never loads during a deck answer. Not yet re-observed.)*
- [x] Updating a deck page after an edit keeps its link and uploads no image it already had.
      *(2026-11-16: a fresh run found the Falthis page by title through `list` with `limit: 200`,
      read its published `data.json` back, carried every face's `src` over, and republished in
      place — 114 cards, 0 uploads. That run replaced the skill's sha256 matching, which would have
      made the model transcribe one hash per card.)*

**Found and fixed during the live run (2026-11-16):** Archidekt refused a drop that carried only a
URI list (the review fix had dropped the HTML part), so the drag again carries an escaped `<img>`
of the face's `cards.scryfall.io` `uri` — author confirmed the drop works; basic-land count changes
now render as cards in the cut and added columns (author request); a cut land card takes the
deck's single land role (author request), which removed "Role not known" from the Manabase pass;
`next_names` paging worked on its first real use (177 cards in two calls, the first 49,364
characters); and short indexed image names cut the upload results to about a third.
- [x] [PC-04](../../../PLUGIN-PRD.md#pc-04--card-viewer) gains a dated note saying this route
      supersedes it. [CAP-01](../../../MCP-PRD.md#cap-01--card-search) criterion 15,
      [OQ-13](../../../MCP-PRD.md#oq-13--should-a-card-search-result-carry-image-uris-and-at-what-cost)
      and [PQ-13](../../../PLUGIN-PRD.md#pq-13--what-sets-images-normal-when-the-viewer-is-enabled)
      gain only a dated "consumer superseded" note.
- [x] The CAP-05 and PC-07 statuses reflect the criteria actually verified. Nothing is marked
      delivered on static checks alone.
- [x] `doc-sync` is dispatched as the closeout, and its diff is reviewed before commit.
