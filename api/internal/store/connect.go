package store

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// minConns connections are opened, and their statements prepared, before
// the first request: one page load fires the people list, the cells and the
// summary at once, and none of them should wait on a connect.
const minConns = 4

// statements is every query the store runs. Each new connection prepares all
// of them up front; connect_test.go fails if a query is missing.
var statements = []string{
	countPeopleSQL,
	peoplePageSQL,
	peopleAfterSQL,
	matchingPeopleSQL,
	peopleByIDSQL,
	weeklyAllocationSQL,
	weeklyAllocationMatchingSQL,
	updateWeeklyHoursSQL,
	personExistsSQL,
	projectHoursSQL,
}

// Connect opens a pool with the session settings the store's queries assume.
//
// JIT is off: the planner can't see that an assignment spans only a few days,
// overestimates the day expansion by ~50x, and then spends ~400 ms compiling
// a query that runs in ~1 ms. These are short, interactive queries; JIT only
// pays off for long analytical ones.
//
// plan_cache_mode stays at its default (auto). Measured on the seed with
// EXPLAIN ANALYZE, a generic plan for weeklyAllocationSQL saves 0.3-1 ms of
// planning on small grids but runs the 500-person summary 10-20% slower
// (43 -> 53 ms over 13 weeks), and auto already keeps the custom plans.
func Connect(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	cfg.ConnConfig.RuntimeParams["jit"] = "off"
	cfg.MinConns = max(cfg.MinConns, minConns)
	cfg.AfterConnect = prepareStatements
	return pgxpool.NewWithConfig(ctx, cfg)
}

// prepareStatements parses every query once per connection, so the first
// request to use a connection doesn't pay for a Parse/Describe round trip.
//
// Each statement is prepared with its SQL text as its name. pgx gives it a
// stable server-side name (stmt_ + a hash of the SQL), and Query(ctx, sql)
// looks the text up among prepared statements before its own statement
// cache, so the store keeps calling Query with the SQL constants and hits
// these. Calling by a short name instead would break any DBTX that didn't
// come through Connect; by text, such a connection just prepares on demand.
func prepareStatements(ctx context.Context, conn *pgx.Conn) error {
	for _, sql := range statements {
		if _, err := conn.Prepare(ctx, sql, sql); err != nil {
			return fmt.Errorf("prepare %.40q: %w", sql, err)
		}
	}
	return nil
}
