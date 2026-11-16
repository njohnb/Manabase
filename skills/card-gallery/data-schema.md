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

## Not yet

`edits`, comparison, combo and deck-vs-deck pages are later versions of this schema. Do not add
fields the table above does not name; the viewer ignores them.
