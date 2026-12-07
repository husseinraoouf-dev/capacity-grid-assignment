package store

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Connect opens a pool with the session settings the store's queries assume.
//
// JIT is off: the planner can't see that an assignment spans only a few days,
// overestimates the day expansion by ~50x, and then spends ~400 ms compiling
// a query that runs in ~1 ms. These are short, interactive queries; JIT only
// pays off for long analytical ones.
func Connect(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	cfg.ConnConfig.RuntimeParams["jit"] = "off"
	return pgxpool.NewWithConfig(ctx, cfg)
}
