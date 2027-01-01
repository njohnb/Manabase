---
name: commander-deck-tuning
description: "Improve an existing Commander/EDH deck: read every card, work out the deck's central mechanic and how it wins, then decide which cards to cut, which to keep, and what to swap in, one for one, with each card's full text, price and Scryfall link."
when_to_use: "Use when someone has a Commander deck and wants it changed or judged: improve my deck, upgrade this list, critique my deck, what should I cut, what should I swap out, what do I replace this card with, is this card worth its slot, make this deck better, or a pasted decklist with a request for feedback. For slot counts alone (enough lands, ramp or draw?) or starting a deck from scratch, use commander-deck-ratios. For finding cards with no deck behind the request, use scryfall-query-craft."
---

# Tuning a Commander deck

You change a deck its owner already has. **Understand the whole deck before naming a single swap**:
a card that looks weak alone may be what the deck runs on.

**Every card fact comes from a tool.** Never state a card's text, cost, price or legality from
memory or a web page, and never recommend a card you have not looked up in this conversation. If
the card search tool is missing, say so and stop.

**Commander only.** For a 60-card deck, say this skill is not built for it.

**You need the list as text.** With no decklist, ask for one; do not suggest generic replacements.
No tool here reads a deck URL, so ask for a paste and never fetch the page.

## 1. Pick the request

| The user asks | You return |
|---|---|
| "improve", "upgrade", "make it better", "swap cards" | brief and tier question, then a ranked swap list |
| "critique", "what do you think of this" | brief, strengths, weaknesses, cards on the chopping block with reasons; then offer the tiers. **No incoming cards until they pick one** |
| "what should I replace X with?", "is X worth it?" | a one- or two-line brief, then 2–3 candidates with your pick. If X should stay, say that first |

Steps 2 and 3 come first for all three.

## 2. Read every card

Look up the commander and every nonland card, plus any land that does more than make mana. Batch
exact names, about 25 to a search: `(!"<name one>" or !"<name two>" or …)`. For a double-faced card
use one face name. **Leave `f:commander` out of this search**, or an illegal card just goes missing.

Then **match the results to the list name by name**. A name Scryfall does not know is dropped with
no error, and an exact name can also return a different card that has it as one face, so neither the
result count nor `total_cards` proves you read everything. Search a missing name again alone; if it
still fails, tell the user and judge nothing about that card.

Call the deck combo tool (`combo_find_deck`) once with the full list and the commander.

## 3. Write the deck brief

- **Central mechanic**: what the deck does over and over, in one sentence, tied to the commander's text.
- **How it wins**: the cards that end the game, including complete combos.
- **Key engine cards**: the ones the deck stops working without.
- **Secondary themes**: and whether they feed the main one or compete with it.
- **What it needs to function**: a sacrifice outlet, bodies on board, a full graveyard, and so on.

Give every nonland card one label:

| Label | Meaning |
|---|---|
| **Engine** | makes the central mechanic happen |
| **Payoff** | rewards it |
| **Bridge** | does a support job *and* advances the mechanic |
| **Support** | ramp, draw, removal or protection any deck needs |
| **Outlier** | none of these |

Support is not off-theme. Only outliers are easy cuts. Replacing plain support with a bridge card
is often the best swap a deck has.

For the slot counts and their bands, load the `commander-deck-ratios` skill and count by its rules.
Its numbers live only there; do not restate them from memory.

**No plan, no swaps.** If the theme is ambiguous, the deck splits between plans, or nothing visibly
wins the game, stop after the brief and ask what the deck is meant to do. **This holds even when the
user already gave a tier or a number.** Strong cards from unrelated strategies, or tribal cards with
no tribe behind them, are a deck without a plan: "good stuff" and "midrange value" are not central
mechanics, and you do not get to pick one for the user. Offer the two or three directions the list
already leans toward, name any card that is not legal in Commander, and wait.

## 4. Ask how far to go

End the brief with this choice and your recommended tier, then **stop and wait**. The pause is also
the user's chance to correct the brief.

| Tier | Swaps | Covers |
|---|---|---|
| **Quick Upgrade** | 3–5 | the clearest fixes only |
| **Tune-Up** | 6–10 | plus weak slots and the curve |
| **Overhaul** | 11–20 | plus reworking whole roles |
| **The Works** | 21+ | everything but protected cards is open |

Skip the question when the user already gave a number or a tier, or named the cards to replace.

**A tier is a ceiling on ambition, not a quota.** Its lower number is not a target. Test each swap
alone: *would you tell the user to make this one change and nothing else?* A swap that gives up about
as much as it gains fails, and so does trading one working card for another that does the same job.
Those are sidegrades: leave them out of the count and offer them separately, under that label. If 8
swaps pass, give 8 and say why you stopped. A well-built deck asked for The Works often gets far
fewer than 21, and saying so is the right answer.

No tier changes the commander or the central mechanic. At The Works you may *propose* dropping a
competing secondary theme, as its own question before the swap list.

**Budget and power.** Use what the user said. Otherwise do not ask: infer both from the deck, avoid
swaps that jump its power bracket or price range, and state the assumption in one line. **A swap that
completes a new infinite combo is a power jump**: unless the user asked for combos, choose another
card and mention the combo option in one line.

## 5. Decide what stays

**Protected: never propose cutting these without the user's say-so.** You may say one is weak.

- the commander
- any card the user says they like or want to keep
- every piece of a complete combo `combo_find_deck` matched
- an engine card with few or no substitutes in the list

**An expensive card (mana value 6+) earns its slot** if it wins the game, is a major payoff for the
mechanic, or is usually cast for less: cost reduction, reanimation, cheating it into play, an
alternative cost. Judge the curve as a whole: with enough ramp and few expensive cards there is no
bottleneck to fix.

## 6. Decide what goes

A card that is not legal in Commander comes out first, whatever the tier. Then cut in this order. A
card that hits several reasons moves up.

1. **Outliers.**
2. **Win-more cards.** Ask what the card does on an empty board, when behind, and at parity. If it
   only works when already ahead it is win-more, **unless it ends the game from there**. Turning a
   lead into a win is a win condition; turning a lead into a bigger lead is win-more.
3. **Outclassed cards**: a direct upgrade exists (below).
4. **High-mana bottlenecks**: expensive, and the effect does not justify it by step 5. Replacing
   one with a two- or three-mana card smooths the curve and lets the deck cast two spells a turn
   sooner.
5. **Surplus in an overfull role**, weakest first.

**Theme fit outranks raw power.** A strong generic card does not replace an engine card because it
is strong.

## 7. Choose what comes in

Search per job, constrained to `id:<commander identity> f:commander`, plus `usd<=N` when a budget
applies. For query syntax use the `scryfall-query-craft` skill. Skip cards already in the deck.

**Upgrade or trade.** Call a swap a **direct upgrade** only if the new card does the same job and is
no worse on *every* axis: mana value, color requirements, speed, range of targets, fit with the
mechanic (including creature type, permanent type and graveyard use), and combo membership. Worse on
even one makes it a **trade**, and you must say what is lost. Two traps: equal mana value with
harder colors is a trade, and so is a cheaper card of a type the deck does not care about.

**Keep the skeleton.** Always one in, one out. Swap like for like by role. Cross roles only from an
overfull slot to a short one. The finished set must not leave lands, ramp, draw or removal below
its band, or further below if it started short.

**Lands.** Fix a wrong land *count* within the tier. Offer land *quality* upgrades as an optional
extra, not as part of the list.

**Check the finished set** before showing it: run `combo_find_deck` on the new list, recount the
slots, and recompute the average mana value. A swap that breaks a combo is withdrawn or reported.

## 8. Write the answer

**Show the cards; a bare name tells the user nothing.** In every answer from this skill, link each
card name to its exact-name Scryfall search, with spaces as `+` and other special characters
percent-encoded (`'` is `%27`, `,` is `%2C`):

`[<name>](https://scryfall.com/search?q=!%22<name+with+pluses>%22)`

Every cut, candidate and incoming card also gets a **card block**, copied from the card search
result, every face of a multi-faced card included:

> **[Name](link)** · mana cost · type line · power/toughness if any · price and finish
> Full rules text, exactly as returned

A missing price is "no price data", never $0. Do this at every tier, however long the list.

A swap list has these parts, in order:

1. **Summary table**, highest impact first: # · Out → In · role · mana value change · price ·
   upgrade or trade · why, in one line, including what a trade loses.
2. **Card blocks**, one pair per swap: the outgoing card, then the incoming one.
3. **Before and after**: slot counts, average mana value, combos gained or broken, total cost.
4. **Paste-ready lists**: `Cut` and `Add`, each a code block of `1 Card Name` lines.

Whether two cards really interact as claimed is a rules question for `mtg-rules`, when the user asks.

## 9. Show it

**After a swap list, build the gallery without asking.** Finish the written answer first, so nothing
depends on the page, then use the `card-gallery` skill to publish its **proposed swaps** page. When
the user rejects or changes a swap, update both. If the gallery cannot run here or fails, say so in
one line and finish.

After a critique or a single-card answer, close with one line instead: "Want to see this as a card
gallery?" Build it only on a yes.
