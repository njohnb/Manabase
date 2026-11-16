# `data.json` — the page data

`viewer.html` renders whatever `data.json` sits beside it. You write this file; you never edit the
viewer. Every value comes from the deck source or from the card images tool's answer — never from
memory.

## Top level

| Field | Type | Required | Meaning |
|---|---|---|---|
| `schema` | `1` | yes | This schema's version. |
| `kind` | `"deck"` | yes | The page layout. Only `"deck"` exists in this version. |
| `title` | string | yes | The deck name. The same string is the page's published title — it is how the page is found again. |
| `generated` | `YYYY-MM-DD` | yes | Today's date. Pages are snapshots. |
| `decks` | array of one deck | yes | The deck shown (below). |
| `cards` | object, keyed by card name | yes | One entry per distinct resolved card (below). |
| `not_found` | array of strings | yes | Every name the tool reported in `unresolved_cards` or `unhandled`, as written in the source. `[]` when none. |

## A deck — `decks[0]`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | The deck name. |
| `stated_total` | integer or `null` | yes | The card count the source itself states ("100 cards", "IMPORT LIST (100 cards)"). `null` when the source states none. Never computed by you — the page computes its own total and compares. |
| `cards` | array | yes | One entry per line of the deck: `{ name, quantity, role?, commander? }`. |
| `edits` | array | no | The deck's edit passes, oldest first (see "Edit passes" below). |

Each entry:

- `name` — the tool's canonical `name` for a resolved card (it is the key into `cards`); the name
  as written in the source for a card in `not_found`. **Every entry is in one or the other.**
- `quantity` — a positive integer. A prose list with no quantities means `1` each, except a basic
  land the source counts ("2 Swamp", "16 basics: 10 Forest…").
- `role` — optional. The section or category heading the card sits under in the source, as
  written there, without its count (`Ramp`, `Sacrifice outlets`). Omit it on every card when the
  source has no categories; the page then hides the role sort.
- `commander` — `true` on each commander, omitted otherwise. Commanders are pinned above the stacks.

## A card — `cards["<name>"]`

Copied from the card images tool's entry for that card:

| Field | Type | Required | From |
|---|---|---|---|
| `scryfall_id` | string | yes | `scryfall_id`. A dragged card carries a Scryfall link built from it, so deck builders such as Archidekt recognise the drop. The page never loads anything from it. |
| `mana_value` | number or `null` | yes | `mana_value` |
| `type_line` | string or `null` | yes | `type_line` |
| `colors` | string or `null` | yes | `colors`, copied exactly: color letters in WUBRG order (`"BRG"`), `""` for a colorless card, `null` when the tool returned `null`. The page's color mix counts these. Never fill it in yourself, and never copy `color_identity` into it. |
| `image_status` | string or `null` | yes | `image_status`. `missing` or `placeholder` puts a "no final image yet" label on the card. |
| `faces` | array, in the tool's order | yes | One `{ name, src? }` per entry of the tool's `faces`. |

`src` is the face's uploaded asset URL (`/_blob/…`), exactly as the upload returned it. Leave it
out while the image is not uploaded yet, or when the tool returned an `error` for that face; the
page then shows a labeled stand-in in its place. Two or more faces give the card a flip control.

## Edit passes — `decks[0].edits`

Optional, and additive: `schema` stays `1`. Leave it out when the deck has no edit history; the
page then shows no Edits tab. When present, it is an array of passes **oldest first**, in the order
the changes happened (the source's order when it gives no other). The page reverses it, so the
newest pass shows first and an undated pass keeps its place among the others.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `title` | string | yes | The pass's name as the source gives it (`Synergy pass`, `Changes from the original list`). Your own label only when it has none (`Before/after diff`). |
| `date` | `YYYY-MM-DD` or `null` | yes | The date the source states. `null` when it states none; the page labels the pass undated. Never guessed. |
| `note` | string | no | The pass's own one-line purpose, as written (`sharpen deathtouch+trample, add a force-block package`). |
| `swaps` | array | no | Paired changes: `{ out, in, reason?, out_role?, in_role? }`. |
| `added` | array | no | Cards added with no pair: `{ name, quantity, reason?, role? }`. |
| `cut` | array | no | Cards cut with no pair: `{ name, quantity, reason?, role? }`. |
| `quantities` | array | no | Count changes to a card that stays: `{ name, from, to, reason?, role? }` (`Forest` 16 → 10). |
| `other` | array of strings | no | Any change none of the above can hold, **quoted as written**. |

A pass records at least one change. Every rule:

- `out`, `in` and every `name` is a key into `cards` or an entry in `not_found`, exactly like a deck
  line. **Cut cards included**: the Edits tab shows them, so they go into the card images call and
  get a `cards` entry, though they are not in `decks[0].cards`.
- `reason` is the source's own words for why (the parenthesis after a swap, the note beside a
  land). Omit it when there are none; never write one yourself.
- `from` and `to` are whole numbers, different from each other; `0` is allowed.
- `out_role`, `in_role` and `role` name the role category a card filled, spelled like the deck's
  roles. The page takes a card still in the deck's role from the deck line, so set these only for a
  card that is not in the deck now (a cut card, mostly) and only when the source or your own earlier
  recommendation says which role it filled. The page shows a net change per role and counts a card
  with no known role as "role not known".
- **No pairing known** (a before/after diff): leave `swaps` out and list the changes in `added` and
  `cut`. The page shows the pass as a plain diff.

## Not yet

Comparison, combo and deck-vs-deck pages are later versions of this schema. Do not add fields the
tables above do not name; the viewer ignores them.
