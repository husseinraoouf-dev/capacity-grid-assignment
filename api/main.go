package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"time"

	"capacity/api/internal/capacity"
	"capacity/api/internal/httpapi"
	"capacity/api/internal/store"

	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	ctx := context.Background()

	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://capacity:capacity@localhost:5432/capacity?sslmode=disable"
	}

	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		log.Fatalf("connect: %v", err)
	}
	defer db.Close()

	for i := 0; i < 30; i++ {
		if err = db.Ping(ctx); err == nil {
			break
		}
		time.Sleep(time.Second)
	}
	if err != nil {
		log.Fatalf("ping: %v", err)
	}

	// Wiring: Postgres store -> capacity rules -> HTTP.
	svc := capacity.NewService(store.New(db))
	api := httpapi.New(svc)

	log.Println("listening on :8080")
	log.Fatal(http.ListenAndServe(":8080", api.Routes()))
}
