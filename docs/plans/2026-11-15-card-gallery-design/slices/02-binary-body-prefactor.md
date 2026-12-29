# 02: Prefactor — the HTTP client can return a binary body

**Mode:** AFK.

**What to build:** the one HTTP module can return a successful response body as raw bytes, in
addition to its existing JSON and text modes. Ticket 03 needs this to download card images
through the same module that every other outbound request uses: same identifying headers, same
lanes, same backoff. No existing tool changes behavior.

**Blocked by:** None (can start immediately).

**Status:** done — on ticket/02-binary-body

- [x] A source spec can select a binary body mode. A successful response is returned as bytes,
      and failures keep the existing structured shape, including the source's own error details
      where it has them.
- [x] Every request in binary mode still carries the app-naming `User-Agent` and an `Accept`
      header, and is queued on its lane like any other request.
- [x] The handler contract is unchanged: nothing throws
      ([D-10](../../../MCP-PRD.md#d-10--tool-handlers-never-throw)).
- [x] Unit tests cover a binary success, a non-2xx failure, and lane timing in binary mode.
- [x] Existing tests pass without edits. `npm run typecheck` is clean, because `npm test` does
      not typecheck. `dist/` is rebuilt.
