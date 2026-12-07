# Decisions

## What did the spec not tell you?

- **What a working day is.** Assignments often run through Saturday and Sunday. I count Monday–Friday only; counting calendar days would put Ana at 56h in a 40h week. No holidays or time off in the data, so none are assumed.
- **What `hours_per_day` means.** Every assignment is stored as 15 rows whose values (0.125–1.0) add up to the real 2/4/5/6/8 — confirmed against the pre-snapshot seed in git history. Rows are summed, never de-duplicated or read as a fraction of a day.
- **What a week is.** ISO Monday–Sunday, keyed by the Monday's date, not the week number (29 Dec 2025 is week 1 of 2026). Ranges are widened to whole weeks so no column shows a partial sum.
- **What "over" means.** Strictly more than capacity: 40/40 is full, not over; 0 capacity with any hours (Eli) is over. The rule lives in one Go function (`NewCell`) used by the grid, the over-capacity filter and the summary — never repeated in SQL.
- **Scale.** "Thousands of people × two years" shaped the API: paged people, server-side search, a 106-week cap, and a split between *who* (`/api/people`) and *their numbers* (`/api/capacity?ids=`) so the client can cache per week and fetch only what's missing. The client then pages with a cursor, renders only visible rows (infinite scroll, one page scroll with pinned filters and header) and prefetches the ±1 week in the background so navigation is instant.
- **What happens after an edit — I changed my mind.** First version: wait for the server, then refetch the visible page (always truthful, short wait). Final: the edit shows instantly as pending, the PATCH returns that person's fresh cells (one request, no refetch), failures roll back and reopen the editor with the reason, success offers Undo, and anything else that might be stale (summary, other weeks) revalidates in the background. Managers make many small edits; the round trip was the friction.
- **What a failed save looks like.** The editor keeps the typed value with "Not saved. <reason>"; numbers don't move. Server down reads as "unavailable", not an error code.

## What did you notice that looked wrong?

- The 15-way fragmentation of every assignment, and all `hours_per_day` values being below 1.
- Eli: 0 weekly hours, 20h assigned. Shown as over.
- `weekly_hours` has no history, so an edit rewrites past weeks too. Left as is — the schema is fixed; the real fix is effective-dated capacity.
- Concurrent edits are last-write-wins. Left as is.
- Performance, found by measuring:
  - expanding all 15 fragments separately made the main query ~6× slower (1.25 s → 0.2 s after collapsing them first);
  - the new summary took ~450 ms, of which ~425 ms was Postgres **JIT-compiling** a query that executes in 1 ms. JIT is now off for the API's connections (~20 ms).
- The weekday rule appears in two SQL statements; a SQL function would unify them, but the schema is fixed input.

## What did the AI get wrong that you caught?

- For saving an edit it went with "save, then reload the visible page" (pessimistic: wait for the server, refetch). For managers making many small edits that round trip was the friction. I had it switch to an optimistic update: show the new hours and over-flags immediately as pending, have the PATCH return that person's fresh cells so nothing is refetched, roll back (and reopen the editor with the reason) if the save fails, and offer Undo on success.
- Near the deadline it proposed cutting scope to fit the time left. I told it not to cut scope and to parallelise instead; it then split the remaining work across workers by file ownership so the branches merged cleanly.
<!-- Other candidates: it changed the API contract before updating the web client, so the app was broken for a few commits until 0a27013; its first editor layout shoved the grid sideways and showed "error (502)" to managers — only visible by opening the app. -->

## What would you do differently with a week?

- Effective-dated capacity, holidays and time off — `NewCell` is already the single place they'd plug in.
- A precomputed person-week rollup so the summary and over-filter stay fast at hundreds of thousands of people. Measured on a 300k-person scratch DB: grid pages/cells stay at 6–30 ms, but a 2-year summary takes ~33 s and 3 weeks ~2 s; an index on `people(name, id)` would take deep pages from 0.6 s to ~1 ms. (The same run found summary/over-filter hanging ~1 call in 5 from a bad generic plan over a 300k-id array — fixed by filtering in SQL.)
- Indexes on `people(name, id)` and `assignments(person_id, start_date, end_date)` (schema was fixed input here).
- Optimistic-concurrency on edits (version / If-Match) so two managers can't silently overwrite each other.
- A team/manager concept instead of name search, and "only over capacity" as the default landing view.
- Back/forward through range navigation (pushState + popstate) — today filters use replaceState so Back doesn't replay every tweak.
- On macOS overlay scrollbars the pinned sideways scrollbar only shows while scrolling; a always-visible custom bar would fix it.
- Theme without the flash: store the System/Light/Dark choice in a cookie instead of localStorage and render `data-theme` on the server (SSR), so a refresh paints the right theme from the first frame. Today it's applied client-side before React renders, which still leaves a brief flash when the choice differs from the OS.

## Beyond the brief
- Tests first for the backend; one commit per step.
- Layered API (rules / SQL / HTTP) and a `Store` interface with an in-memory fake, so rules are tested without a database.
- Minimal, instant, cached: split read model, PATCH returns cells, gzip (2.75 MB → 40 KB worst case), ETag/304 revalidation, queries prepared on connect, ±1-week prefetch.
- Manager UX: summary + over filter, project breakdown, quick picks with undo, shortcuts, fit-to-screen, logo, theme switcher, filters in the URL.
- 100× scale checked on a 300k-person scratch database rather than assumed — which found a real hang (summary/over-filter ~1 call in 5) from a bad generic plan over a 300k-id array; fixed by filtering in SQL.
