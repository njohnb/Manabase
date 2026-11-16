---
name: card-gallery
description: "Show a Magic: The Gathering deck as a gallery of full card images — a private claude.ai page with the cards in overlapping piles by type, role, name or mana value, the commander pinned, every card expanding to full size — built from a decklist file or a pasted list, and updated in place when the deck changes."
when_to_use: "Use when someone explicitly asks to see or visualize cards: show me this deck, visualize my decklist, lay out these cards, open the gallery, update the gallery. Do not run it on your own after a card search, a deck review or a combo answer; at most offer it in one line."
---

# Card gallery

You turn a deck into a page of real card images. The **card images** tool (`card_images`) resolves
the names and caches each card's image on disk; the **Artifact** tool publishes the page and holds
the images as the page's own assets. `viewer.html` in this skill's folder is the only page
template. You write the page **data** (`data.json`), never page code.

## When to run

- **Run** when the user asks to see cards: "show me this deck", "visualize my list", "update the
  gallery".
- **Offer, in one line, and wait for a yes** at the end of a deck, edit or combo answer. Never run
  it unasked, and never offer it after a plain card search.
- **This version shows one deck.** Edit passes, side-by-side comparisons, combo walkthroughs and
  deck-versus-deck pages are not supported yet. Say so in one line; do not imitate them.

**No fallback.** If the card images tool or the Artifact tool is not among your tools, say which
one is missing and stop. A text table, a markdown list of image links, or a page pointing at
Scryfall's image host is not a gallery: an artifact page cannot load images from another host and
shows blank cards with no error. Never fetch images yourself, and never build an image address
from a card id.

## 1. Read the deck

Read whatever the user gave you — a file path or pasted text — into this structure. No parser
exists; you are the parser.

- **Deck name.** The file's title line or heading, else the file name without extension.
- **Stated total.** Only a count the source itself states ("100 cards", "IMPORT LIST (100
  cards)"); `null` when it states none. Never your own sum.
- **Cards and quantities.** `1 Card Name` lines give both. A prose list with no quantities is one
  copy each, except basics the source counts.
- **Roles.** The heading a card sits under, without its count: `# --- Ramp (8) ---` → `Ramp`;
  `Sacrifice outlets (8): A, B, C` → `Sacrifice outlets`.
- **Commanders.** A Commander(s) section or a `Commander:` line.

When a file has **both** a categorised prose list and a quantity list, take names and quantities
from the quantity list and roles from the categories. Prose often drops the comma inside a
card's name, and commas also separate cards, so match each prose name to the
closest quantity-list name; a card no category covers has no role. Card names come only from the
source, never from memory.

**Swap logs** (`OUT -> IN` lines, dated passes, "OUT: … IN: …") are not shown in this version, but
note the cards they cut — step 2 fetches them too.

## 2. One card images call

Call the card images tool **once** with every distinct name on the page **plus every cut card from
the swap logs**, up to 200 names (split across calls only beyond that). For a double-faced card send
the name as written; the tool handles `Front // Back`.

Read the answer:

- Each entry's `name` is the canonical name and becomes the card's key. `requested` (present only
  when it differs) maps it back to the source's spelling — rewrite that deck line to `name`.
- `unresolved_cards` and `unhandled` → `not_found`, spelled as the source has them. Keep their deck
  lines; the page shows them as labelled stand-ins. **Never drop a card.**
- A face with `file` is on disk at `<image_dir>/<file>`. A face with `error` has no image; leave its
  `src` out and the page shows a labelled stand-in.

## 3. Find the page, or start one

The page's title **is the deck name**. Call the Artifact tool's `list` with `limit: 200` (the
default shows only the newest few) and look for an artifact titled exactly that.

- **Found:** `read` it (a republish to a page not read in this conversation is refused), then list
  its assets (`list`, `scope: "assets"`, with its `url`; follow `next` to the end).
- **Not found:** you will create it in step 5.

## 4. Stage the files

Make a folder in your scratchpad with a **short** name, `cg/<short-slug>/` — every upload result
repeats each file's full path, so long paths cost context on every card:

- Copy `viewer.html` from this skill's folder **byte for byte**. Do not edit, regenerate or
  re-indent it. The Artifact tool has you read a file you did not write before publishing it;
  reading is fine, changing it is not.
- Copy every image file the page shows into `images/` under it.
- Write `data.json` by `data-schema.md` in this skill's folder. Every field comes from step 1 or
  step 2.

## 5. Publish and upload

**Upload only what the page lacks.** Hash each staged image (sha256). An image whose hash is in the
page's asset listing is already there: use that listed asset's `url`. Upload the rest with the
Artifact tool's `publish`, `url` set, `asset: true`, and `file_paths` — **at most 25 per call**.
Each result gives the new asset's `url`.

- **New page:** publish `viewer.html` first, with `title` set to the deck name, `capabilities:
  {"assets": {}}`, `files: {"data.json": "<staged data.json>"}`, `icon: "cards"`, and a one-line
  `description`. Then upload the images, write each face's `src` into `data.json`, and publish
  `viewer.html` again from the same path.
- **Existing page:** upload the missing images, write every `src`, then publish `viewer.html` with
  that page's `url` and `files: {"data.json": …}`. Omit `capabilities` and `icon`; the page keeps
  them.

`src` is the asset's `url` exactly as returned (`/_blob/…`). Never a local path, never Scryfall.

## 6. Report

Give the link, the page's count line ("source says 100, gallery shows 100", or the mismatch), and
every not-found name. The page is private; do not suggest sharing it. If the counts disagree, say
which lines you could not place rather than adjusting the stated total.

## When it goes wrong

- **The card images tool fails** (`bad_request`, a rate limit): fix and retry once or twice, then
  report. Do not publish a page missing cards it should show.
- **Faces carrying `error`**: publish anyway — those cards show stand-ins — and say how many.
  Calling the tool again later retries only the missing images.
- **An upload is refused or declined**: the page still renders, with stand-ins for those cards. Say
  which ones.
