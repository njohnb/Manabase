# `data.json` — the page data

`viewer.html` renders whatever `data.json` sits beside it. You write this file; you never edit the
viewer. Every value comes from the deck source or from the card images tool's answer — never from
memory.

## Top level

| Field | Type | Required | Meaning |
|---|---|---|---|
| `schema` | `1` | yes | This schema's version. |
| `kind` | `"deck"`, `"compare"`, `"combo"` or `"versus"` | yes | The page layout. `"compare"`, `"combo"` and `"versus"` are described under "Comparison pages", "Combo walkthrough pages" and "A versus page" below. |
| `title` | string | yes | The deck name (for the other kinds, see their sections). The same string is the page's published title — it is how the page is found again. |
| `generated` | `YYYY-MM-DD` | yes | Today's date. Pages are snapshots. |
| `decks` | array of decks | deck and versus pages only | One deck for `"deck"`; exactly two for `"versus"` (below). A comparison or combo page has no `decks`. |
| `cards` | object, keyed by card name | yes | One entry per distinct resolved card (below). |
| `not_found` | array of strings | yes | Every name the tool reported in `unresolved_cards` or `unhandled`, as written in the source. `[]` when none. |

## A deck — `decks[0]`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | The deck name. |
| `stated_total` | integer or `null` | yes | The card count the source itself states ("100 cards", "IMPORT LIST (100 cards)"). `null` when the source states none. Never computed by you — the page computes its own total and compares. |
| `cards` | array | yes | One entry per line of the deck: `{ name, quantity, role?, commander? }`. |
| `edits` | array | no | The deck's edit passes, oldest first (see "Edit passes" below). |

The page's **Export** button writes these entries out as `<quantity> <name>` lines, commanders first,
then the order given here. On a proposed swaps page, `cards` is the deck with the swaps applied.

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
| `mana_value` | number or `null` | yes | `mana_value` |
| `type_line` | string or `null` | yes | `type_line` |
| `colors` | string or `null` | yes | `colors`, copied exactly: color letters in WUBRG order (`"BRG"`), `""` for a colorless card, `null` when the tool returned `null`. The page's color mix counts these. Never fill it in yourself, and never copy `color_identity` into it. |
| `image_status` | string or `null` | yes | `image_status`. `missing` or `placeholder` puts a "no final image yet" label on the card. |
| `faces` | array, in the tool's order | yes | One `{ name, src?, uri? }` per entry of the tool's `faces`. |

`src` is the face's uploaded asset URL (`/_blob/…`), exactly as the upload returned it. Leave it
out while the image is not uploaded yet, or when the tool returned an `error` for that face; the
page then shows a labeled stand-in in its place. Two or more faces give the card a flip control.

`uri` is the face's `uri` from the card images tool, copied exactly. It is what a card dragged off
the page carries, so a deck builder can recognise the drop; the page never loads anything from it.
Leave it out when the tool returned none; that face is then not draggable.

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
  recommendation says which role it filled. **One inference is allowed:** a card whose `type_line`
  from the card images tool is a land (its front face says `Land`) takes the deck's land role when
  the deck has exactly one role holding lands (`Lands`, `Mana base`, …). Nothing else is inferred.
  The page shows a net change per role and counts a card with no known role as "role not known".
- **No pairing known** (a before/after diff): leave `swaps` out and list the changes in `added` and
  `cut`. The page shows the pass as a plain diff.

## Comparison pages — `kind: "compare"`

Additive: `schema` stays `1`. A comparison page shows a handful of cards side by side at full size,
in the order given. It carries the top-level fields above, the same `cards` table and `not_found`,
**no `decks`**, and one `compare` object:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `compare.cards` | array of strings | yes | The card names in the order to show them, two or more, no repeats. Each is a key into `cards` or an entry in `not_found`, exactly like a deck line; a not-found card keeps its place as a labelled stand-in. |
| `compare.note` | string | no | The user's own framing of the comparison, quoted as they wrote it. Never your verdict. |

**Title:** the user's own name for the set when they gave one; otherwise the card names joined by
` vs ` (`<Card A> vs <Card B> vs <Card C>`).

## Combo walkthrough pages — `kind: "combo"`

Additive: `schema` stays `1`. A combo page shows one combo's cards in order beside its steps and
results. It carries the top-level fields above, the same `cards` table and `not_found`, **no
`decks`**, and one `combo` object. Every field in `combo` is copied from **one** combo in the combo
tool's answer (`combo_search` or `combo_find_deck`), word for word — never written from memory,
never reworded, never completed:

| Field | Type | Required | From the combo tool's |
|---|---|---|---|
| `combo.id` | string | yes | `id` |
| `combo.source` | `"combo_search"` or `"combo_find_deck"` | yes | The tool that returned it (`source` is the one field not copied from the answer itself). |
| `combo.uses` | array | yes | `uses`, in its order: `{ name, quantity, zones?, must_be_commander? }`. `name` is the card images tool's canonical `name` (a key into `cards`), or the combo tool's name as given when it is in `not_found`. |
| `combo.requires` | array | no | `requires`: `{ template, quantity, zones? }`. A `template` describes a card the combo needs, not a card; the page shows it as text. Leave it out when the tool returned none. |
| `combo.prerequisites` | string | no | `prerequisites`, as returned. Leave it out when absent. |
| `combo.description` | string | yes | `description`, as returned. The page shows one step per line. |
| `combo.produces` | array of strings | yes | `produces`: the results. |
| `combo.mana_needed` | string | no | `mana_needed`, as returned (`{U}{U}`). |
| `combo.color_identity` | string | no | `color_identity`. |

`zones` is the tool's zone letters, copied: `H` hand, `B` battlefield, `G` graveyard, `E` exile,
`L` library, `C` command zone. `must_be_commander` is `true` when the tool says so, omitted
otherwise. Fields the tool returns that this table does not name (`bucket`, `legal`, `popularity`,
`bracket_tag`, `oracle_id`, `mana_value_needed`) stay out: the page does not show them.

**Title:** the combo's card names in the tool's order joined by ` + `, then ` combo`
(`<Card A> + <Card B> combo`).

## A versus page — `kind: "versus"`

Additive: `schema` stays `1`. A versus page compares **exactly two** decks, `decks[0]` (deck A)
and `decks[1]` (deck B). Never three: a third deck is refused, not dropped. Each deck has the same
fields and rules as `decks[0]` above, except that it carries no `edits`.

**Title:** `<deck A name> vs <deck B name>`.

- One `cards` table and one `not_found` list serve both decks. A card in both decks has one entry.
- The page matches the two decks **by card name**, the key into `cards`. Names are canonical, so a
  `Front // Back` card is the same key in both decks; the page also matches a bare front-face name
  to its `Front // Back` name.
- Quantities are compared, never added across decks: a card in both decks with different counts
  is shared, and its card shows both counts (`A ×2 · B ×8`).
- `role` is optional in each deck. The page offers the role sort when either deck has roles, and
  takes a shared card's role from deck A first.
- The page computes every count it shows: the Venn regions (distinct cards only in A, in both,
  only in B) and each deck's copy total.

## Not yet

Do not add fields the tables above do not name; the viewer ignores them.
