# Design — Card gallery

**Drafted 2026-11-15** from a brainstorming and grilling session with the author. This is a
**plan, not a binding document.** It proposes one capability and one component. Neither is a `CAP`
or a `PC` until its block is appended to [MCP-PRD §5](../MCP-PRD.md#5-capabilities) or
[PLUGIN-PRD §5](../PLUGIN-PRD.md#5-components) under the template, with §6, §7 and §9 updated in
the same session. Working names: **CAP-05** (card images, the server half) and **PC-07** (the card
gallery skill). They become real IDs only when appended. Where this plan and a PRD disagree, the
PRD wins.

## Intent

Manabase produces card lists all the time: a decklist, a set of swaps, a few cards being weighed
against each other, the pieces of a combo. Today every one of them arrives as text, and the author
has to take Claude's word for which card is which. The author wants to **see the cards**, as full
card images laid out for the job at hand, with no browser trip to Scryfall.

This is the same need [PC-04](../PLUGIN-PRD.md#pc-04--card-viewer) wrote down on 2026-08-11 ("I
want to see the actual card while I'm working in a session"). It is met by a different route. PC-04
specified a `PostToolUse` hook that pushes cards to a local daemon on `127.0.0.1`. This design
publishes a **claude.ai artifact** instead: there is no daemon and no hook, a page is rebuilt only
when someone asks, and the page has a link that can be reopened or shared.

**Decided with the author:** this route supersedes PC-04. PC-04 is left exactly as written and
gains a dated note that says so.

## Goals

1. Show full, unaltered card images in five layouts:
   - **Deck view:** cards stacked in overlapping columns grouped by category, each card expanding
     to full size on hover (on tap, on touch screens). The commander is pinned at the top.
   - **Deck edit:** paired swap rows (OUT card → IN card, with the reason when one is known).
     Unpaired additions and cuts are listed below the pairs, and a net change is shown per role
     category. Every edit pass appears as its own section, newest first.
   - **Comparison:** a handful of cards side by side at full size. Card summaries use this layout.
   - **Combo walkthrough:** the combo's cards in order beside its steps and results.
   - **Deck vs. deck:** **two** decks only. A two-circle Venn diagram shows counts (only A /
     shared / only B), clicking a region filters the stacks below to that region, and the stacks
     keep every sort option.
2. Sort by **type** (from the type line), **role** (see below), **name**, and **mana value**.
3. **One page per deck, updated in place.** An edit republishes the same page, so the link and the
   already-uploaded images carry over. A different deck gets a different page. Comparison, combo
   and deck-vs-deck pages are their own pages.

## Non-goals

- Three-way deck comparison (decided: two decks only in v1).
- Reading decks from Moxfield or Archidekt URLs. Deck reading is a queued capability in
  [MCP-PRD §6](../MCP-PRD.md#6-phases) and is not built.
- Prices, legality, oracle text or any other live data on the page. Pages are snapshots.
- The Chat tab or Claude Desktop extensions. **v1 targets Claude Code only** (CLI and the Desktop
  Code tab), the surface where Claude has the Artifact tool and a shell.
- Choosing a printing. Input decks carry names only, so each card shows Scryfall's default
  printing.
- Any automatic trigger after an ordinary card search.

## Anti-goals: failures even if it technically works

- **Hotlinking images.** An artifact's content security policy blocks every image host but the
  artifact's own, **with no visible error.** This was verified 2026-11-15 by publishing a probe
  page: the publish returned "viewers' browsers block those requests". A page that points
  `<img src>` at `cards.scryfall.io` renders blank cards.
- **Assembling an image URL from a card `id`**, or fetching `api.scryfall.com/...format=image`
  from the page. Both turn every displayed card into a call on the 2/second card lane from
  outside the server's rate limiter. That route was rejected upstream
  ([OQ-13](../MCP-PRD.md#oq-13--should-a-card-search-result-carry-image-uris-and-at-what-cost))
  and stays rejected.
- **A skill issuing its own HTTP requests** (`curl` against Scryfall). Every outbound request goes
  through [`src/http/client.ts`](../../src/http/client.ts), which owns the app-naming
  `User-Agent`, the lanes and the 429 backoff
  ([MCP-PRD §3.4](../MCP-PRD.md#34-rate-limits-are-hard-constraints-not-guidance)).
- **Cropping, filtering or distorting a card image**
  ([MCP-PRD §3.3](../MCP-PRD.md#33-legal-and-terms-of-service)). Overlapping stacks are allowed:
  no image is altered, and every card is shown in full on hover. A stack that clipped the
  hover-expanded card, or a viewport too small to show it whole, would break this.
- **Card facts in the skill** ([PLUGIN-PRD §3.6](../PLUGIN-PRD.md#36-skills-carry-instructions-never-facts)).
  Type lines and mana values come from the tool, never from the skill text or Claude's memory.
- **Silently dropping a card.** A name that does not resolve is shown on the page as a labeled
  placeholder and listed in a visible "not found" strip. It is never omitted.

## Constraints discovered during the session

- **Scryfall has no bulk image download.** `GET /bulk-data` (queried 2026-11-15) lists seven JSON
  files and no image archive. The batch step is `POST /cards/collection`, at 75 identifiers per
  request on the 2/second lane ([MCP-PRD §4.1.2](../MCP-PRD.md#412-batch-resolution)), and it
  returns `image_uris`. Image files are then fetched one at a time from `cards.scryfall.io`, which
  [§3.4](../MCP-PRD.md#34-rate-limits-are-hard-constraints-not-guidance) rates unlimited.
- **Image sizes, measured 2026-11-15** (one card, front face): `small` 12,913 bytes, `normal`
  85,067, `large` 130,620. Embedding `normal` images as base64 text in the page would put a
  100-card deck near 12.8 MB, against the 16 MB page limit. That is why images are uploaded as
  assets instead.
- **Artifact assets** (`publish` with `asset: true`) are served from the artifact's own address,
  survive republishing, and upload up to 25 files per call under one approval. **Unverified:**
  the tool says files outside the working directory must go one per call. Whether the scratchpad
  counts as outside is the first thing the build checks (ticket 0).
- **`/cards/collection` rejects a combined `Front // Back` name**
  ([MCP-PRD §4.1.2](../MCP-PRD.md#412-batch-resolution) addendum). The new tool splits on ` // `
  and looks up the front face.
- **Artifact files publish only from the working directory or the scratchpad**, never from the
  installed plugin's folder. The skill copies the template into the scratchpad before publishing.

## Ticket 01 findings (2026-11-15) — the image route is a go

The spike was run in-session with the author, against a throwaway private artifact. Deleting it needs the author's confirmation, so the author
deletes it.

- **Scryfall's image-use guidance:** `scryfall.com/docs/api`, `/docs/api/images` and
  `/docs/api/bulk-data` returned **HTTP 403** to an honestly identified fetcher, so nothing was
  routed around ([MCP-PRD §3.7](../MCP-PRD.md#37-undocumented-and-bot-protected-third-party-apis)).
  The author opened `/docs/api/images` in a browser and pasted it. **It is silent on re-hosting,
  caching and usage.** It covers formats and `image_status` only. The data-use terms are as
  [MCP-PRD §3.3](../MCP-PRD.md#33-legal-and-terms-of-service) recorded on 2026-07-29: display
  rules plus "add value", and no re-hosting prohibition. **The author decided to proceed.**
  **[verified: author-pasted text]**
- **The WebP formats are now documented as replacements** (`thumb`, `grid`, `display`, `crop`,
  `art` replace `small`, `normal`, `large`, `border_crop`, `art_crop`). That supersedes
  [MCP-PRD §4.1.4](../MCP-PRD.md#414-card-image-uris)'s "do not model the undocumented five",
  which ticket 03 records as a dated addendum there. Measured on Sol Ring: `normal` JPG 76,561
  bytes, `grid` WebP 41,294, `large` JPG 117,727, **`display` WebP 57,524**. **Decided with the
  author: the gallery uses `display`** (672×936), which is sharper on hover than `normal` and
  smaller. Across 25 real deck cards, `display` averaged ~77.5 KB (1,938,310 bytes in total).
  **[verified]**
- **`image_status`** (`missing`, `placeholder`, `lowres`, `highres_scan`) is documented. A card
  whose status is `missing` or `placeholder` carries a "Scryfall has no final image yet" label on
  the page. `card_images` returns the status per card. **[verified: author-pasted text]**
- **25 images uploaded from the scratchpad in one `file_paths` call** under one approval, at
  about 0.55 s per image. **[verified]**
- **A page `fetch()`es a `data.json` published beside it**, and `<img>` elements pointing at the
  returned `/_blob/<id>` asset URLs rendered. The author confirmed 25 of 25 loaded on the live
  page. **[verified]**
- **Republishing kept every asset**, and the asset listing reads back. **Every listed asset
  carries its sha256**, so a later run decides what to upload by hashing local images against
  the listing, with no separate record of what a page holds. Each page holds up to 1 GiB or
  5,000 files. **[verified]**

## Re-hosting images (decided with the author)

Uploading images as assets stores copies of card images on claude.ai, on a page that can be
shared. [MCP-PRD §3.3](../MCP-PRD.md#33-legal-and-terms-of-service) governs how images are
*displayed*, and forbids repackaging Scryfall data without added value; it does not address
re-hosting. Decision:

- Pages are **private by default** (the Artifact tool's default). Sharing is the author's manual
  act, and the skill does not suggest it.
- **Every page carries the Fan Content disclaimer verbatim**
  ([MCP-PRD §3.3](../MCP-PRD.md#33-legal-and-terms-of-service)), worded for the page.
- The added value is the layouts, sorting, diffs and Venn view. The page is not a passthrough.
- **Ticket 0 reads Scryfall's own image-use guidance before any code is written.** A clear "do
  not re-host" stops the build. If the guidance is ambiguous, the builder returns to the author
  rather than proceeding.

## Approaches considered

**Where images come from** (the deciding question):

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | The skill runs `curl` against Scryfall | No server change; bypasses the rate limiter, the headers and the one-HTTP-module rule | Rejected (anti-goal) |
| B | Build [CAP-01](../MCP-PRD.md#cap-01--card-search) criterion 15 (`images: "normal"` on `card_search`) and have the skill download the links | Already decided upstream; settles [PQ-13](../PLUGIN-PRD.md#pq-13--what-sets-images-normal-when-the-viewer-is-enabled) for this route. But a 100-card deck becomes an unverified `!"A" or !"B" or …` query, and the download still happens in the skill | Rejected |
| **C** | **A new tool: names in, images saved to the server's cache, local paths out** | One request per 75 cards; every request goes through the HTTP module; images cached across decks. Costs a new `CAP` | **Chosen by the author** |

**How images reach the page:** upload as artifact assets (**chosen**: images stay sharp on hover,
the 16 MB page limit no longer applies, and edits re-upload nothing) versus embedding `small`
thumbnails as base64 text (fits comfortably but blurs when a card expands).

**What the plugin ships:** one skill carrying a fixed template (**chosen**,
[P-07](../PLUGIN-PRD.md#p-07--skills-not-commands)) versus a slash command or an agent.

## Design

### The server half: CAP-05, `card_images`

- **Input:** `names: string[]`, deduplicated and trimmed by the existing `cleanNames()`. There is
  a hard cap; the builder picks it, sized so that two 100-card decks plus their cuts fit in one
  call.
- **Behavior:** split any ` // ` name to its front face → resolve through `resolveNames()` in
  [`src/scryfall/collection.ts`](../../src/scryfall/collection.ts) (batched at 75, which reuses
  `combo_find_deck`'s path) → for each face with `image_uris.normal` (on the card, or on each
  `card_faces` entry for a multi-faced card, per
  [MCP-PRD §4.1.4](../MCP-PRD.md#414-card-image-uris)), download it into
  `<cacheDir>/images/<scryfall_id>-<face index>.webp` unless it is already there. **Amended
  after ticket 01:** the format is `image_uris.display` (WebP), not `normal`. The output also
  carries each card's `image_status`.
- **Output per card:** the name as requested, the canonical name, `scryfall_id`, `mana_value`,
  `type_line`, and `faces: [{ name, path }]`. Card-level `unresolved_cards` and `unhandled` work
  as they do in [CAP-03](../MCP-PRD.md#cap-03--card-rulings). A card that resolved but whose image
  download failed is reported per face and never dropped.
- **Transport:** `src/http/client.ts` currently reads JSON or text bodies, and needs a binary
  body. Image downloads get their own `SourceSpec` and lane for `cards.scryfall.io` with the
  app-naming `User-Agent`. The builder picks the lane timing; it should be polite even though the
  host is unlimited.
- **Never throws** ([D-10](../MCP-PRD.md#d-10--tool-handlers-never-throw)). File-system access is
  injected, as in `src/rules/store.ts`, so the handler stays a plain function in tests
  ([D-03](../MCP-PRD.md#d-03--testability-handlers-callable-as-plain-functions)).
- **The cache keeps everything in v1.** At ~85 KB per face, 1,000 cards is about 85 MB. Eviction
  is an open question, not a v1 feature.
- The response is small (paths, not image bytes), so the 50,000-character budget is not a
  concern at the cap.
- **Plugin only, not the MCPB bundle** (builder-check call). Local file paths are useless on the
  Chat tab, which has neither a shell nor the Artifact tool. `tests/manifest.test.ts` gets one
  deliberate, named exemption for `card_images` rather than a looser comparison.
- The image cache is a new on-disk store. It is described inside the CAP-05 block, not given its
  own `D-` decision (builder-check call).

### The plugin half: PC-07, the `card-gallery` skill

**Files:** `skills/card-gallery/SKILL.md` and `skills/card-gallery/viewer.html`, which is the
only page template. Nothing links outside the skill folder.

**Flow for one run:**

1. Collect the cards from the conversation or from a local deck file the author points at.
   **Claude does the reading; there is no code parser** (decided with the author). The skill
   describes the target structure (cards and quantities, commanders, roles, edit passes), and
   Claude fills it from whatever format it is given. The author's real files differ widely: one
   uses `1 Card Name` lines with `# --- Role (n) ---` section headers and dated `OUT -> IN` swap
   logs; another is prose, with categories written as comma-separated paragraphs and no quantity
   lines. Both are in scope.
   - Section or category headings → the **role** of the cards under them.
   - Swap logs → **edit passes**. A pass with no date keeps its position and is labeled undated.
     Changes that cannot be paired appear in their pass as **quantity rows**
     (`Forest 16 → 10`), or else as an **"other changes"** note quoted as written. They are
     never dropped.
   - Pairs can also come from Claude's own recommendations earlier in the conversation, for
     example from [PC-05](../PLUGIN-PRD.md#pc-05--commander-deck-ratios). With no pairing known,
     the edit view falls back to a plain before/after diff.
   - **Count check:** the page shows the total the source states next to the total it shows
     ("file says 100, gallery shows 100") and flags any mismatch. This replaces the safety a
     strict parser would have given.
2. Call `card_images` once with every name the page needs, **including cut cards**, which the edit
   view still shows.
3. Copy the returned image files and `viewer.html` into the scratchpad, write `data.json` beside
   them, and upload the images that are not yet assets on this page. Each page's existing
   asset list says which are already there.
4. Publish `viewer.html` with `data.json` as a supporting file. On an update, republish to the same
   URL; usually only `data.json` and any new images change.
5. Report the link, how many cards were shown, and any not-found names.

**Finding an existing page:** a page is matched to a deck by its title, which is the deck name,
through the Artifact tool's `list`. No deck file is modified to remember a URL.

**`data.json` must carry**, with the exact schema left to the builder: the page kind (deck,
comparison, combo, deck vs. deck), a title, the generation date, one or two decks (cards,
quantities, section/role, commanders), a card table keyed by name (`mana_value`, `type_line`,
faces with their asset URLs), edit passes (date, title, swaps with reasons, unpaired adds and
cuts), combo steps and results, and the not-found list.

**`viewer.html`:**
- Loads `data.json` from its own address and renders the layout for its kind. A deck page has two
  tabs, **Deck** and **Edits**; the Edits tab is shown only when passes exist.
- **Type sort** buckets by the card's main type in a fixed order (Creature, Planeswalker, Battle,
  Instant, Sorcery, Artifact, Enchantment, Land). A multi-type card goes to its first bucket in
  that order, so an Artifact Creature counts as a Creature. **Role sort** appears only when the
  data carries roles. **Name** and **mana value** sorts are always available.
- **Double-faced cards:** hover expands the front face; a flip control shows the back.
- The chosen sort is remembered per viewer in browser storage, with a fallback when storage is
  unavailable.
- Must work at phone width, in light and dark themes, and with keyboard focus, per the artifact
  page contract.

**Triggering (decided with the author):** the skill runs when the author explicitly asks to see cards ("show me",
"visualize this deck", "lay out these swaps"). Otherwise Claude may *offer* it in one line at the
end of a deck, edit or combo answer, and never runs it without a yes. It never runs after a plain
card search.

**No fallback.** If the Artifact tool or `card_images` is unavailable, the skill says so and
stops. It never substitutes a text table dressed as a gallery or hotlinked images. This is the
lesson of PR #24.

**Tool names:** the skill refers to `card_images` by its bare registered name, never a scoped
string ([P-12](../PLUGIN-PRD.md#p-12--plugin-name-and-server-key); `tests/skills.test.ts`
enforces it).

## Build order

0. **Verify the image pipeline (throwaway spike, before any code).** First, read Scryfall's
   image-use guidance (see "Re-hosting images" above). Then check three things: (a)
   upload 25 images from the scratchpad in **one** `file_paths` call; (b) a page `fetch()`es a
   `data.json` published beside it; (c) an `<img>` pointing at a returned asset URL renders. **If
   (a) fails**, uploads fall back to one approval per card, which reopens the assets-versus-embedding
   decision. Stop and take it back to the author.
1. **CAP-05 `card_images`**: binary transport, the handler, tests with a fake HTTP client and
   fake FS, `register.ts` and the MCPB manifest (the manifest test fails on drift), and a live
   acceptance check that respects the 600 ms spacing.
2. **`viewer.html`**, built against a hand-written `data.json` for each of the five layouts.
3. **The `card-gallery` skill**: frontmatter quoted, the frontmatter-parse test, the no-card-facts
   review, and confirmation that it loads in a real session's skill listing. A skill that passes
   static checks is not a skill that loads.
4. **Documents:** append the CAP-05 block (§5, §6, §7, §9 of MCP-PRD) and the PC-07 block (§5,
   §6, §7, §9 of PLUGIN-PRD); add a dated note on PC-04 saying this route supersedes it; then
   `doc-sync`. [CAP-01](../MCP-PRD.md#cap-01--card-search) criterion 15,
   [OQ-13](../MCP-PRD.md#oq-13--should-a-card-search-result-carry-image-uris-and-at-what-cost) and
   [PQ-13](../PLUGIN-PRD.md#pq-13--what-sets-images-normal-when-the-viewer-is-enabled) are left
   untouched apart from a dated note that their consumer is superseded. Whether criterion 15 is
   still worth building for its own sake is a later call.

## Left to the builder

The `card_images` name cap; the image lane timing; the `data.json` schema; the visual design of
the page (tokens, type, stack overlap); the order of the five layouts within ticket 2; and test
fixture choice.

## Open questions this raises (not blocking v1)

- **Image cache eviction.** Unbounded in v1.
- **Does PC-07 need a loads-and-fires criterion?** The same question is still open for PC-01.
- **Does the plugin version move?** The release job's bump step writes it on the PR to `main`, as
  usual.
