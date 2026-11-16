# 05: Edits tab — swap passes as add/remove tables

**Mode:** AFK. It is built and checked against hand-written page data and a preview. The author's
visual sign-off happens in ticket 08.

**What to build:** a deck page gains an **Edits** tab whenever the deck has edit history. Each edit
pass appears as its own section, newest first. Paired swaps show the cut card next to the card
that replaced it, with the reason. Changes that can't be paired are still shown, never dropped.
The skill teaches Claude to pull these passes from swap logs, from its own earlier
recommendations, or from a before/after diff. Details are in the
[design](../../2026-11-15-card-gallery-design.md), under "The plugin half" (flow step 1).

**Blocked by:** 04.

**Status:** ready-for-agent

- [ ] The Edits tab appears only when passes exist. Passes are shown newest first, and an
      undated pass keeps its position with an "undated" label.
- [ ] Each paired swap row shows the OUT card image, the IN card image and the reason when there
      is one.
- [ ] Unpaired additions and cuts are listed below the pairs. Quantity-only changes appear as
      quantity rows (`Forest 16 → 10`). Anything else appears as an "other changes" note quoted
      as written.
- [ ] Each pass shows its net change per role category when roles exist.
- [ ] With no pairing known, the tab falls back to a plain before/after diff.
- [ ] Cut cards have images, because the skill includes them in its `card_images` call.
- [ ] The author's real swap log, with pairs, an undated pass, an `OUT:`/`IN:` list and a basics
      rebalance, is encoded as page data and renders with no change lost.
