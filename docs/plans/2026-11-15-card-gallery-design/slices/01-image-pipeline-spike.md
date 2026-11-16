# 01: Image pipeline spike — Scryfall image terms and artifact assets

**Mode:** HITL. Each upload asks the author for approval. A no-go, or Scryfall guidance that is
ambiguous, goes back to the author.

**What to build:** before any code exists, prove the image route the
[design](../../2026-11-15-card-gallery-design.md) depends on, or stop the plan. The spike first
reads Scryfall's own guidance on using and re-hosting card images. Then a throwaway private
artifact shows real card images uploaded as artifact assets, with its card data loaded from a
`data.json` published beside the page. The spike's code is thrown away. Its findings are what
this ticket delivers.

**Blocked by:** None (can start immediately).

**Status:** done — 2026-11-15, **go**. Findings are in the design under "Ticket 01 findings".

- [x] Scryfall's image-use guidance is read, using honest identification and single spaced
      requests, per [MCP-PRD §3.7](../../../MCP-PRD.md#37-undocumented-and-bot-protected-third-party-apis).
      If it clearly forbids re-hosting, **stop the plan** and report to the author. If it is
      ambiguous, or the page is blocked, report to the author before going on. *(The pages
      returned 403. The author pasted the images page, which is silent on re-hosting, and
      decided to proceed.)*
- [x] 25 images are uploaded from the scratchpad in **one** `file_paths` call under one
      approval. If that is refused, because the scratchpad counts as outside the working
      directory, **stop**: uploads would need one approval per card, which reopens the
      assets-versus-embedding decision, and that decision is the author's.
- [x] A page `fetch()`es a `data.json` published beside it as a supporting file.
- [x] An `<img>` pointing at an uploaded asset URL renders for the author. The author confirms
      this on the live page.
- [x] Republishing the page leaves its assets in place, and the asset listing can be read back.
- [x] The findings are written as a dated note in the
      [design](../../2026-11-15-card-gallery-design.md), recording what was verified and what was
      inferred, and the probe artifact is deleted. *(The delete needs the author's confirmation,
      which this session can't collect, so the author deletes it.)*
