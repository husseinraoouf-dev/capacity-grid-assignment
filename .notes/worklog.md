# Worklog

Running notes on how this got built — decisions, assumptions, dead ends, and anything
left unfinished. Append as you go; a line or two per entry is right.

---

## 2026-12-07 — backend tests first

- **Seed fragments:** every logical assignment is stored as 15 rows (person, project, dates identical) whose `hours_per_day` (0.125–1.0) sum to the original 2/4/5/6/8. Confirmed against the pre-snapshot seed in git (`087fdb7^:db/seed.sql`). So `hours_per_day` is hours and rows are summed — never `DISTINCT`, never read as an FTE fraction.
- **Working days = Mon–Fri.** Assignments routinely start/end on weekends; counting calendar days would put Ana at 56h in a 40h week. No holidays/time-off in the data; assumed none.
- **Weeks are ISO Monday–Sunday, keyed by the Monday date** (not week number — 2025-12-29 is ISO week 1 of 2026). A range that doesn't start on a Monday / end on a Sunday is widened to whole weeks rather than showing partial sums.
- **Over-allocated = allocated > capacity, strictly.** Exactly 40 of 40 is fully booked, not over. Capacity 0 with any allocation (Eli) is over.
- Hand-computed oracle for people 1–5 over 2025-12-29..2026-01-18 (Ana 40/0/30, Bo 32/8 across the Fri–Mon split, Cem 4/12, Dee 45 over, Eli 20 vs 0) is now `TestCapacityKnownPeople`.
- Integration tests run each test inside a transaction that is rolled back, so PATCH tests don't dirty the dev DB. They skip without `DATABASE_URL`. Run with the stack up (no local Go needed):
  `docker run --rm --network capacity-grid-assignment_default -e DATABASE_URL='postgres://capacity:capacity@db:5432/capacity?sslmode=disable' -v "$PWD/api:/src" -w /src golang:1.26-alpine go test ./...`
- This commit is test-only and intentionally doesn't build yet (`parseWeekRange`, `routes`, db interface come next).

## 2026-12-07 — GET /api/capacity

- **Shape:** top-level `weeks` (Monday dates) plus per-person `weeks` cells aligned by index — `{allocated, capacity, overAllocated}`. Dates aren't repeated per cell; at 500 people × 106 weeks that matters. `from`/`to` in the response are the *widened* range so the client knows what it actually got.
- **Pagination + search on the server** (`limit` default 50 / max 500, `offset`, `q` name substring) — production is thousands of people × two years; the client should never pull the whole roster. Ordered by name, id for stable pages.
- **Three queries, not one:** count, people page, then allocation only for that page's ids (sparse — only weeks with hours; Go fills zeros). Kept the SQL readable over squeezing it into one statement. They don't share a snapshot, so a PATCH landing mid-request could in theory mix old/new — acceptable for now.
- Search uses `strpos(lower(name), lower(q))` instead of `ILIKE` so `%`/`_` are literal without escaping. Not indexable either way; at scale add `pg_trgm` or a team filter (no team concept in the schema yet).
- Day expansion is integer date arithmetic (`start + n`, Monday = `d - (isodow-1)`), deliberately not `generate_series` over timestamps / `date_trunc`, which go through timestamptz and the session time zone.
- `newWeekCell` is the single seam for capacity rules — holidays or effective-dated hours would change only that.

## 2026-12-07 — PATCH /api/people/{id}

- Body is exactly `{"weeklyHours": n}`, 0 ≤ n ≤ 168, decimals allowed (37.5 is a real contract). Unknown fields, trailing data, null, strings → 400 with `{"error": ...}`; unknown id → 404. id parsed as int32 so an overflowing id is a 400, not a Postgres error.
- Returns the person as stored, **not** recomputed cells: cells depend on the range/page/search the client is showing, so the client refetches its own view. Keeps PATCH independent of the read model.
- Last write wins — no version/If-Match. Two managers editing the same person concurrently would silently overwrite. Deferred.
- **Domain gap, left as-is:** `weekly_hours` has no effective date, so changing it rewrites capacity for every past week too. Real fix needs a capacity-history table (schema is fixed input here).

## 2026-12-07 — query performance check

- Worst case on the seed (500 people × 2 years): first version 1.3 s / 2.7 MB. EXPLAIN showed ~900k day rows — every one of the 15 fragment rows was being expanded separately. Collapsing rows per (person, start, end) before expanding: SQL 1251 ms → 206 ms, endpoint ~0.5 s, output byte-identical (md5 of the 2-year response compared before/after).
- Default page (50 people × 2 years): ~40 ms, 280 KB. That's the path the grid uses.
- Not done (deferred): a `(person_id, start_date)` composite index or a pre-aggregated weekly table for thousands of people; `pg_trgm` for search. Schema is fixed input here, so these are notes, not changes.

## 2026-12-07 — grid + editing

- **After a save: pessimistic + refetch the visible page**, not optimistic and not a local patch. Capacity feeds every cell's over flag and the server owns that rule; a local patch would duplicate it in TS. The editor stays in "Saving…" until both the PATCH and the refetch finish, so new hours never sit next to old flags. Refetch is one page (~50 people, ~40 ms). Cost: a short wait instead of instant feedback.
- **Failed save:** editor stays open with the typed value and the server's message (`role="alert"`); grid numbers untouched (they were never changed). Network failure gets its own message. If the PATCH succeeds but the refetch fails, the status line says so and the banner offers Retry — the grid is marked as last-loaded data rather than silently stale.
- Client validates only "is a number"; the 0–168 range is enforced by the API and its message is shown — one rule, one place.
- Over-allocation is shown three ways (red fill, ▲ marker, bold) plus screen-reader text, not by colour alone. Other bands (light/busy/full) are presentation only.
- Search is debounced and server-side; the page offset is tied to the query it was set for, so a new search starts at page 1 without a wasted request.
- Names render with `dir="auto"` for the Arabic/Hebrew entries.
- **Deferred:** a server-side "only over-allocated people" filter — the most useful thing for a manager with thousands of people, but not in scope. Row virtualisation not needed at 50/page.

## 2026-12-07 — range controls

- Range lives in `App` and in the URL (`?from=&to=`, `replaceState`) so a view survives reload and can be shared. Kept the original default (2025-12-29..2026-01-16) because that's where the seed's hand-written people are booked; "This week" jumps to today keeping the current number of weeks.
- Prev/next shift both ends by 7 days (length preserved). Picking a start after the end drags the end along (and vice versa) rather than allowing an invalid range. The >106-week cap is left to the API's 400, shown in the grid's error banner.

## 2026-12-07 — web tests

- Vitest (`docker compose exec web npm test`): date maths incl. a zone west of UTC and a DST boundary, range-edge dragging, cell bands, and the grid's two save paths — failed save (message shown, typed value kept, no refetch, nothing claims success) and successful save (one PATCH, one refetch, 40h now shows as over against 32h). `fetch` is stubbed; no MSW, to stay within installed deps.
- Tried `process.env.TZ` in tests first — works at runtime but `tsc` fails without `@types/node`; `vi.stubEnv` does the same with no new dependency. The Auckland "today" test only passes if the TZ switch is real, so it isn't vacuous.

## 2026-12-07 — opened it and used it (verification)

- Numbers on screen match the hand oracle for people 1–5. Cross-checked the API against an independent brute-force SQL (day-by-day join, same weekday rule) for all 500 people over 2025-01-06..2026-12-27: 13,550 non-zero person-weeks, 0 mismatches. (Same rule on both sides — this checks the implementation, not the rule.)
- Saved Ana 40→32 in the UI: her 40h week flipped to over, page summary went 4→5, no reload. Tried 200 → server's message shown, typed value kept, numbers unchanged. Stopped the api container mid-session → save failed visibly, banner offered Retry, restarting the api and pressing Save again worked. Restored Ana/Bo to 40 afterwards.
- **Found and fixed by looking:** (1) opening the editor widened the hours column ~4x and shoved the grid sideways — fixed width now; (2) a previous "Saved …" notice stayed next to a new failure — cleared on each attempt; (3) with the API down, the Vite proxy returns 502, which showed as "The server returned an error (502)" — any 5xx now reads as "server unavailable", and the editor prefixes "Not saved." so it's unambiguous; (4) picking a >2-year range surfaced the raw API message in a stale-data banner with a pointless Retry — the range controls now refuse it inline (cap mirrors `maxWeeks`; API still enforces).
- Week nav, "This week" (2026-12-07, highlighted), mid-week picks widening to whole weeks, Arabic/Japanese search, and paging (51–100 of 500) all checked in the browser.
- Left as-is: the page summary counts over-allocated people on *this page* only, not across all 500 — a server-side count/filter is the real fix (see deferred filter above).

## 2026-12-07 — round 2: backend for a faster, richer grid

- **Layers:** `internal/capacity` (weeks, the `NewCell` rule, validation, a `Service` over a `Store` interface), `internal/store` (all SQL), `internal/httpapi` (parsing, status codes, JSON). `main.go` only wires them. A new rule touches `capacity`; a new data source implements `Store` (see the in-memory fake in `service_test.go`); a new endpoint is a handler + a service method.
- **Read model split (contract change):** `/api/people` (who) and `/api/capacity?ids=` (their cells) instead of one combined call, so the client can cache cells per week and fetch only the weeks it's missing. The old combined shape is gone — the web is the only consumer.
- **One rule, three uses:** the over-capacity filter and the summary go through `NewCell` in Go rather than repeating `allocated > weekly_hours` in SQL. Cost: they load allocation for everyone matching the search (fine at 500 × a few weeks; at thousands × 2 years they'd want a precomputed weekly table).
- PATCH accepts `?from&to` and returns the person's fresh cells — one round trip for an edit instead of save + refetch. The range is validated *before* the write, so a bad range can't half-apply.
- Project breakdown reuses the weekly query's span-collapse and weekday rule. The "weekday" rule now exists in two SQL statements — kept them side by side and commented; a SQL function would be the fix if the schema weren't fixed input.
- **Found by timing, not guessing:** summary took ~450 ms for three weeks. EXPLAIN ANALYZE: 1 ms of execution, ~425 ms of **JIT compilation** — the planner estimates 333 days per span (real: ~7). JIT is now off per-connection in `store.Connect` (tests use it too). Summary/over-filter ~20 ms; earlier "2-year × 500 = 0.5 s" was largely JIT as well.
- gzip: 2.75 MB → 40 KB for the worst case; typical calls are < 1 KB.

## 2026-12-07 — round 2: web catch-up + parallel work

- The API contract change (people vs cells) broke the web between commits 21553c0 and 0a27013. Fixed by having `fetchCapacity` call `/api/people` then `/api/capacity?ids=` and join them — the smallest safe bridge, so the grid kept working while the bigger data-layer rewrite happens.
- An empty search page no longer makes any cells/summary call (first draft fetched the summary just to learn the widened range — pointless when there are no rows).
- Remaining round-2 work split across parallel workers by **file ownership** so branches merge without conflicts: API (ETag/304 revalidation, prepared statements + warm pool, keyset cursor), web data layer (TanStack Query, per-week cell cache with request batching, virtualization + infinite scroll, optimistic edits + undo), web UI (tokens/theme, responsive layout, logo/favicon, summary bar, breakdown popover, quick picks, shortcuts, fit-to-screen). Integration (wiring UI components into the grid) is done by the lead after merging.
- Scale is measured, not assumed: a scratch `capacity_scale` DB (300k people, 50k with full 2-year histories, 15 fragments per assignment, same schema/indexes) behind a second API instance. Dropped afterwards.

## 2026-12-07 — round 2 merged: caching, scale, UI refresh

**API (merged from the API worker)**
- ETag on every GET 200 (hash of the plain JSON) + `Cache-Control: private, no-cache`; matching `If-None-Match` → 304, no body. Verified through the Vite proxy. The ETag saves transfer and parsing, not the query — there's no `updated_at` to version on (schema is fixed).
- Behind gzip the ETag is weak (`W/`), like nginx: gzip and plain bodies differ byte-wise; If-None-Match compares weakly, so either one revalidates.
- Every store query is prepared on connect (named by its SQL text, so the existing `Query` calls hit them unchanged) + 4 warm connections. First request after start: people 24→7 ms, cells 50→13 ms, summary 132→48 ms. A test fails if a new query isn't in the prepare list.
- `plan_cache_mode` measured custom vs generic: no consistent win (generic better for 1 id, worse for 500) — left on `auto`.
- Keyset paging: `/api/people?after=<cursor>` → `nextCursor`. Offset still works; both together is a 400. The over-filter path asks the store who comes after the cursor (Postgres sorts names by en_US collation, which Go can't reproduce).

**Web data layer (merged from the data worker)**
- TanStack Query. People in pages of 100 (infinite scroll, next page requested while ~2 screens remain). Cells cached per (page of people, week) through a DataLoader-style batcher: weeks asked for in the same tick become one `/api/capacity` call per contiguous run; a seen week costs nothing.
- ±1-week prefetch (my refinement): only after the visible people and cells have settled, on `requestIdleCallback` (200 ms timeout fallback), as its own request, for the pages on screen only. Next/prev then renders with zero requests.
- Edits: optimistic preview (`allocated > newHours`) marked pending; PATCH asks for the visible range ±1 week so prefetched neighbours come back with the save; server cells replace the preview; rollback is per person (not a whole-cache snapshot) so data that arrived mid-save survives; Undo toast. Measured live: 1 PATCH + 1 background summary, no cell refetch.
- People list doesn't refetch on window focus (hundreds of loaded pages would refetch one by one). With the over filter on, an edit refetches the loaded pages — deferred: `maxPages`/cursor-based refetch.

**UI (merged from the UI worker)**: tokens + light/dark, logo and favicon, responsive 360px→wide, SummaryBar, Popover (anchored / bottom sheet), CellBreakdown, QuickPicks, shortcuts (←/→/t//), Fit to screen.

**Integration (me) — found by tests and by looking**
- Wired SummaryBar (its switch drives the over filter), cell → project breakdown popover (fetched on first open, cached), quick picks, `--load` utilisation bars.
- The hours editor moved into a Popover: rows must keep a fixed height for virtualization, and an inline editor + quick picks + error can't fit.
- Tests caught: dialog and input shared a label; an editor reopened after a failed save rendered before its anchor button existed, so "Not saved" never showed — anchor now held in state.
- Browser caught: rows rendered 58px while the virtualizer assumed 40px (spacers drift). Now one `--row-h` token used by both CSS and JS; verified rows == token and spacers + rows == list height at top and 300 rows down.
- Browser caught (my bug): a stray declaration I inserted in tokens.css invalidated the whole phone breakpoint; at 375px the name+hours columns took the entire width. Fixed; one week column fits.
- `.claude/` (worker worktrees) is excluded locally via `.git/info/exclude`, not committed.

## How to extend (for whoever picks this up)

- **A planning rule** (holidays, effective-dated hours, a different "over" threshold): change `capacity.NewCell` / the `Service` in `api/internal/capacity`. Grid cells, the over filter and the summary all go through it; domain tests run against the in-memory `fakeStore`, no DB.
- **A new data source or query**: implement it in `api/internal/store` behind the `capacity.Store` interface and add the SQL to the prepare list (a test enforces it).
- **A new endpoint**: handler in `api/internal/httpapi` + a `Service` method. gzip, ETag/304 and JSON errors come from the middleware and `writeServiceError`.
- **New client data**: a fetcher in `web/src/api.ts` + a hook in `web/src/data/queries.ts`; components never call `fetch` directly, so caching/prefetch/invalidation stay in one place.
- **A new mutation**: copy `useUpdateWeeklyHours` — optimistic patch, per-entity rollback, write server data back, invalidate what depends on it.
- **A new grid column or cell visual**: `PersonRow` in `CapacityGrid.tsx`; styling via tokens in `web/src/styles/tokens.css`. Rows must stay within `--row-h`.
- **UI primitives**: `web/src/ui/` (Popover, Toast, Logo, shortcuts, fit) are feature-agnostic; feature components live in `web/src/components/`.

## 2026-12-07 — theme switcher

- System / Light / Dark radio group in the app bar; System is the default and sets no attribute, so the OS preference (prefers-color-scheme) applies. Light/Dark set `data-theme` on `<html>`, which the tokens already honoured.
- The choice is kept in localStorage (System clears it) and applied in `main.tsx` before React's first render. That's client-side, so a refresh with a non-system choice can flash the OS theme for a frame. **Deferred:** a cookie + rendering `data-theme` on the server would remove the flash; there's no SSR here (Vite SPA).
- Storage access is wrapped in try/catch (private mode / blocked storage just means the choice isn't remembered).
- The theme-color `<meta>` tags still follow the OS, not the manual override — minor, deferred.
- Theme switch is instant: components have their own transition timings, so a switch used to fade each one to the new colours at its own pace. `switchTheme` adds a `theme-switching` class that sets `transition: none` on everything, applies the theme, flushes styles, and removes the class on the next frame (so hover transitions still work). Measured in the browser: background colours of the body, an over cell, a chip, the app bar and a button are already at their final dark values immediately after the click and on the next two frames; transitions are back to 0.12s afterwards.

## 2026-12-07 — the table is the page (no nested scroll)

- One scroll: the page. The app bar and a **filter bar** (range controls, search, over-only switch) are pinned; the grid's **header strip** sticks right under them. Their heights are measured into `--app-bar-h` / `--filter-bar-h` (`ui/useStickyHeights`), because the bars wrap differently per width.
- Search and the over-only switch moved from the grid to the page (the grid takes `q`/`overOnly` as props), so they can live in the pinned bar. The switch was extracted from SummaryBar (`OverOnlySwitch`); the chips and legend scroll away with the page.
- Virtualization now follows the window: row 0 is the body table's top edge; rows under the pinned bars count as rendered and overscan covers them. "Back to top" on a filter change uses `scrollIntoView` + `scroll-margin-top`.
- **Why two tables:** a sideways-scrolling wrapper is a scroll container, so a sticky `<thead>` inside it sticks to the wrapper, not the page. The header is its own table in a sticky strip whose `scrollLeft` follows the body. Same `<colgroup>` + `table-layout: fixed` + same min-width ⇒ identical columns (verified to the pixel, also after scrolling sideways). The body table keeps a zero-height header for screen readers; the visual strip is `aria-hidden`.
- The body's own horizontal scrollbar would sit under rows that infinite scroll never lets you reach, so a scrollbar pinned to the bottom of the screen drives sideways scrolling (synced both ways).
- Phones: date pickers fold behind a "Dates" button so the pinned stack stays ~a third of the screen (app bar 59 + filter bar 131 + header 53 of 667px).
- **Found by measuring:** an older `table.grid { width: max-content }` overrode `width: 100%`, so header and body sized to their own content and misaligned (76 vs 101px weeks). And fixed layout exposed that the 68–76px minimum week width clipped cells — the widest real cell ("▲ 45 /40") needs ~100px. `--col-week-min` is now 6.5rem (5.75rem on phones with tighter padding); "Fit to screen" uses the same token, so it never picks more weeks than fit.
- Deferred: with overlay scrollbars (macOS) the pinned sideways bar is only visible while scrolling; trackpad/shift-wheel/touch scroll the body directly.

## 2026-12-07 — every filter in the URL

- `?from=&to=&q=&over=1`: range, name search and the over-only filter all round-trip through the URL (`web/src/urlState.ts`, unit-tested), so any view can be reloaded, bookmarked or shared. Defaults are omitted (no `q`/`over` when unset); unrelated params and the hash are kept; invalid values fall back to defaults.
- `replaceState`, not `pushState`: Back shouldn't step through every filter tweak. Search is written from the debounced value, so typing doesn't rewrite the URL per keystroke. Verified in the browser: `?q=fatima&over=1` opens pre-filtered to Fatima Al-Rashid (the only over-capacity Fatima — same as the API test oracle).
- Deferred: listening to `popstate` / pushing history entries for range navigation, if "Back to the previous week" turns out to be wanted.
- Header/body misalignment while scrolling sideways (reported from a screen recording; still frames were pixel-aligned): trackpads/touch scroll the body on the compositor thread, and a header synced from a JS `scroll` handler trails it by a frame, so mid-scroll the header's columns cut off at the pinned column at a different x than the body's. Fixed with a CSS scroll-driven animation (`scroll-timeline: --grid-x x` on the body, `timeline-scope` on the frame): the header table's `translateX` is driven by the body's scroll on the compositor, and the pinned "Person" header gets the opposite shift. JS only publishes `--grid-scroll-max` (ResizeObserver). Verified: header `scrollLeft` stays 0, transform == body scroll, columns aligned at 0/333/1000/max on desktop and at phone width. Browsers without scroll timelines keep the JS sync. I couldn't decode the .mov locally (no ffmpeg), so the cause is inferred from it being motion-only.

## 2026-12-07 — scale run (300k people, 50k with 2-year histories, 12.6M assignment rows)

Scratch DB with the same schema/indexes, second API instance, medians of 5 (gzip). Scratch DB dropped afterwards.

| Endpoint | Median | Notes |
|---|---|---|
| people page, offset 0 / 150k / 299,950 | 0.23 / 0.51 / 0.60 s | seq scan + full 300k sort spilling to disk (no `people(name,id)` index) |
| people, `q=ab` | 0.21 s | |
| cells, 50 people × 1 wk / 3 wk / 2 yr | 6 / 7 / 28 ms | index on person_id; the grid's hot path is fine |
| project breakdown | 3 ms | |
| summary / over filter, 3 weeks | ~2.2 s | **and ~1 call in 5 hung for minutes** (see below) |
| summary, 2 years | ~33 s | reads all 12.6M rows → 6M day rows → 1.4M rows to Go |

- **Bug found by the scale run:** summary and over-filter passed every matching id (300k) as `= ANY($1::int[])`. After five executions on a connection Postgres switched to a generic plan that assumes a small array and probes the ids row by row → hangs. **Fixed** (`weeklyAllocationMatchingSQL`): the search is applied in SQL via a join on `people`, so there's no array to misjudge. On the seed, forcing the generic plan: 11 ms (3 weeks) / 0.4 s (2 years). Grid pages (≤500 ids) and single saves keep the id-array query — measured fine.
- **Still slow at that scale, needs schema changes (fixed input here, so deferred):** a precomputed person-week rollup kept current on writes (summary/over for any range in ms — the only real fix for 2-year summaries); an index on `people(name, id)` so keyset pages stop sorting 300k rows (0.6 s → ~1 ms); optionally `pg_trgm` for search. Without schema changes: aggregate the summary in SQL rather than in Go, raise `work_mem` to stop sort spills.
- Not measured at scale: keyset (`after=`) paging — the scale API image predated it.

## After submission (branch fix/after-review; feat/capacity-view left as submitted)

- Client now pages people by keyset cursor (`after=` / `nextCursor`), not offset. The API side already existed; only `fetchPeoplePage` and its `PageParam` type changed. The test fake rejects `offset=`, so a regression fails loudly.
- The optimistic save preview repeats the over-capacity rule in the browser (`previewCell`, now in `web/src/cells.ts`). Kept on purpose for the instant edit; it is replaced by the server's cells on success, and `cells.test.ts` runs the same cases as the Go `NewCell` test. DECISIONS.md line 8 still says the rule is never repeated: that line is the human's to update.
- Pinned header corner: the frame's full-height shadow showed as a straight edge beside the rounded header. The header's page-coloured strip now covers a shadow's width (`--shadow-gutter`, 1rem = the page gutter's minimum, so no sideways page scroll) and the header card draws its own clipped shadow.
