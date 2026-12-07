# Decisions

## What did the spec not tell you?

- **What a working day is.** Assignments often run through Saturday and Sunday. I count Monday–Friday only; counting calendar days would put Ana at 56h in a 40h week. The data has no holidays or time off, so I assume none.
- **What `hours_per_day` means.** Every assignment is stored as 15 rows whose values (0.125–1.0) add up to the real 2/4/5/6/8 hours; I confirmed this against the pre-snapshot seed in git history. So I sum the rows, never de-duplicate them or read them as a fraction of a day.
- **What a week is.** I use ISO Monday–Sunday weeks, keyed by the Monday's date rather than the week number (29 Dec 2025 is week 1 of 2026), and widen every range to whole weeks so no column shows a partial sum.
- **What "over" means.** I chose strictly more than capacity: 40 of 40 is full, not over; 0 capacity with any hours (Eli) is over. I kept the rule in one Go function, `NewCell`, used by the grid, the over-capacity filter and the summary, and never repeated it in SQL. The browser repeats it once, only to preview a save instantly (`previewCell`); the server's answer replaces the preview, and both sides run the same test cases so they can't drift apart.
- **Scale.** I designed for "thousands of people × two years":
  - people are searched on the server and paged by keyset cursor (`after` / `nextCursor`), so deep pages cost the same as the first; one request covers at most 106 weeks;
  - *who* (`GET /api/people`) is split from *their numbers* (`GET /api/capacity?ids=`), so the client caches numbers per week and fetches only the weeks it is missing;
  - the client renders only the rows on screen, loads more as you scroll, and prefetches the previous and next week in the background, so week navigation is instant.
- **What happens after an edit.** I went optimistic: the edit shows immediately (marked as saving). The PATCH returns that person's updated cells, so nothing is refetched. A failed save rolls back and reopens the editor with the reason; a successful one offers Undo. Anything else that may be stale (summary, off-screen weeks) refreshes in the background.
- **What a failed save looks like.** The editor keeps the typed value with "Not saved. <reason>" and the numbers don't move. If the server is down it says "unavailable", not an error code.

## What did you notice that looked wrong?

- **The data:** every assignment split into 15 fragments, and every `hours_per_day` below 1.
- **Eli:** 0 weekly hours but 20h assigned. Shown as over capacity.
- **No capacity history:** `weekly_hours` has one value, so an edit also rewrites past weeks. I left it because the schema is fixed; the fix is effective-dated capacity.
- **Concurrent edits:** the last save wins. I left it for now.
- **Performance — I measured rather than guessed:**
  - expanding all 15 fragments separately made the main query ~6× slower (1.25 s → 0.2 s after collapsing them first);
  - the summary took ~450 ms, of which ~425 ms was Postgres JIT-compiling a query that runs in 1 ms. I turned JIT off for the API's connections (~20 ms now);
  - at 300k people, summary and the over filter hung about 1 call in 5: passing 300k ids as one array made Postgres switch to a bad reusable plan. I fixed it by filtering by name inside the SQL.
- **Duplicated rule:** the weekday rule appears in two SQL queries. I'd unify them with a SQL function, but the schema is fixed input.

## What did the AI get wrong that you caught?

- **Reload after save instead of an optimistic update.** It first saved, then reloaded the visible page: always correct, but a round trip on every edit, and managers make many small edits. I had it switch to an optimistic update: show the change immediately, have the PATCH return the person's fresh cells, roll back with the reason on failure, and offer Undo.
- **Cutting scope under time pressure.** Near the deadline it proposed dropping features to fit the time. I told it not to cut scope and to parallelise instead; it split the remaining work across workers by file ownership so the branches merged cleanly.

## What would you do differently with a week?

- **Capacity over time:** effective-dated weekly hours, holidays and time off. `NewCell` is already the single place they would plug in.
- **A precomputed person-week rollup.** On a 300k-person scratch database, grid pages stay at 6–30 ms, but a two-year summary takes ~33 s (~2 s for three weeks). A rollup kept current on writes would make it milliseconds.
- **Indexes** on `people(name, id)` (deep pages 0.6 s → ~1 ms at 300k people) and `assignments(person_id, start_date, end_date)`. The schema was fixed input here.
- **Safe concurrent edits:** a version or `If-Match` check so two managers can't silently overwrite each other.
- **Teams:** a team or manager concept instead of name search, with "only over capacity" as the default view.
- **History:** Back/Forward through week navigation (`pushState` + `popstate`). Filters use `replaceState` today so Back doesn't replay every tweak.
- **Sideways scrollbar on macOS:** with overlay scrollbars the pinned bar only shows while scrolling; an always-visible custom bar would fix it.
- **Theme without a flash:** keep the System/Light/Dark choice in a cookie and render `data-theme` on the server, so a refresh paints the right theme from the first frame. Today it is applied in the browser before React renders, which can still flash briefly.

## Beyond the brief

- **Process:** I wrote the backend tests first, then the code, and committed one step at a time.
- **Structure:** I split the API into rules (`internal/capacity`), SQL (`internal/store`) and HTTP (`internal/httpapi`). The rules depend on a `Store` interface with an in-memory fake, so I can test them without a database. See "How to extend" in `.notes/worklog.md`.
- **Fewer and lighter requests:** I split the read model, made the PATCH return the updated cells, and added gzip (2.75 MB → 40 KB worst case), ETag/304 revalidation, queries prepared on connect and the ±1-week prefetch.
- **For managers:** I added summary chips with an "only over capacity" filter, per-project breakdown on a cell, quick-pick hours with Undo, keyboard shortcuts, fit to screen, theme switcher, and every filter kept in the URL.
- **Scale checked, not assumed:** I ran it against a 300k-person scratch database, which is what found the hang above.
