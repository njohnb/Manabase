---
name: update-inventory
description: "Update the user's card inventory page, a searchable gallery of every Magic: The Gathering card they own, from a collection exported from ManaBox as CSV: imports the file, then refreshes the same claude.ai page, or creates it the first time."
when_to_use: "Use when someone types /update-inventory with a CSV path, or asks to update, refresh or create their card inventory or collection page, or to put their ManaBox export on a page. Not for showing a deck or a few cards: that is card-gallery."
argument-hint: "[path to the ManaBox CSV]"
---

# Update inventory

The path the user gave: `$ARGUMENTS`

You import a ManaBox export and bring the user's inventory page in line with it. The **collection
import** tool (`collection_import`) stores the collection, the **inventory page** tool
(`inventory_page`) makes the page's files, and the artifact tool puts them online. `page.html` in
this skill's folder is the page. Typing the command is the go-ahead for all of it: do not ask again
except where this says to.

**Never open the CSV, `data.json` or the picture sheets.** They hold thousands of cards, and no step
needs them in the conversation. If a tool named here is missing, say which one and stop; do not build
the page another way.

## 1. Import

Call the collection import tool with `path` set to the user's path, without surrounding quotes. With
no path, call it with no arguments: it finds the newest export beside the last one. If it then says
nothing was imported before, ask for the path.

- **`saved` is false:** the export would remove a large share of the collection. Tell the user how many
  copies would go, and wait. Only after a yes, call again with the same path and the
  `confirm_large_removal` value. On a no, stop; the page stays as it is.
- **It failed:** give the reason and stop.

## 2. Build

Call the inventory page tool with no arguments. While `done` is false, call it again the same way; each
call works for under a minute. The first build of a large collection takes several calls, so tell the
user once how far along it is. If a call fails, try once more: finished work is kept. Then report it.

## 3. Find the page

- **The answer has `page_url`:** that is the page. If the artifact tool says it no longer exists, call the
  inventory page tool with `all_files: true` and create a new page.
- **No `page_url`:** list the user's own artifacts and look for one titled exactly `Card inventory`. Found:
  update that one. Not found: create it.

## 4. Upload

`upload` holds groups of file names under `folder`. Send one group per upload, in order, each file at its
own name (`s/000.webp`, `data.json`).

- **New page:** title `Card inventory`, icon `cards`. Send `page.html` as `index.html` with the first group.
- **Existing page:** keep its title and icon, and never change who can see it. Send `page.html` as
  `index.html` with the last group. Remove the files named in `remove` in that same upload.
- `upload` is empty: send only `index.html`, so the page gets this version's layout.

Send `page.html` unchanged, straight from this skill's folder. If the artifact tool will not take files
from `folder` or from this folder, copy them to your scratchpad without opening them and send the copies.

Then call the inventory page tool with `published_build` set to that answer's `build` and `page_url` set to
the page's address. Do this only once every group is up: it is how the next update knows what to skip.

## 5. Report

In a few lines: the link, what changed (the import tool's added, removed and changed counts, naming a few),
and the page's card and copy totals. The page shows the prices recorded in ManaBox and their total: say
so, and that anyone who can open the page sees them, when it was created or is shared. Mention skipped rows, cards Scryfall does not know and
`without_picture` only when there are any. A new page is private; say they can share it from the page.
