# 09: Color mix in the deck stats

**Mode:** AFK. It is built against fixtures; the author's visual sign-off happens in ticket 08.

**What to build:** the deck page's stats strip gains a color mix: how many cards are each color,
plus colorless and multicolor. It lets the author check a three-color mana base at a glance. It
needs each card's colors, which `card_images` does not return today. Scryfall already sends them
in the same batch lookup, so this adds no request. The author requested it on 2026-11-15 during
ticket 04's live run. Details are in the [design](../../2026-11-15-card-gallery-design.md).

**Blocked by:** 04.

**Status:** done — on ticket/09-color-mix

- [x] `card_images` returns each card's `colors` and `color_identity`. The CAP-05 block in
      [MCP-PRD §5](../../../MCP-PRD.md#5-capabilities) is amended with a dated note and a §9 row.
      The response stays within the budget decided for CAP-05.
- [x] `data.json` carries `colors` per card, and `data-schema.md` documents it.
- [x] The stats strip shows a color mix: one count per color (W U B R G), colorless, and
      multicolor, with land handling stated on the page. Colors follow the dataviz rules: a
      fixed order, a label beside every mark, and never color alone.
- [x] Every value comes from the tool's answer, never from the skill or memory.
- [x] Tests cover the new fields in the tool and in the schema validator. `dist/` is rebuilt,
      and the typecheck and `npm test` pass.
