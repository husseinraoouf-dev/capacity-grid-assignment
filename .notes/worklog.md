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
