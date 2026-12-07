# Cloudflare deployment

Live at <https://capacity.hussein.raoufs.me> (this branch) and
<https://capacity-submitted.hussein.raoufs.me> (the submitted `feat/capacity-view`
at `f4f8913`, unchanged). Not part of the submission; the Compose setup in the
repository root is unchanged.

- **Web:** `web/dist` served as Workers static assets (single-page app fallback).
- **API:** the Go API in a Cloudflare Container (`Dockerfile` here builds `../../api`;
  `api/Dockerfile` stays the Compose one). `worker.js` sends `/api/*` to it and stops
  it after 10 idle minutes, so the first request after a pause takes a few seconds.
- **Database:** Postgres on Neon, loaded from `db/schema.sql` and `db/seed.sql`. Its
  connection string is the Worker secret `DATABASE_URL`; use Neon's direct host, not
  the `-pooler` one (the API sets session options and prepares queries per connection).

Deploy (needs Workers Paid for Containers, and Docker for the image build):

```bash
make up && docker compose exec web npx vite build   # builds web/dist
cd deploy/cloudflare
npx wrangler@4 secret put DATABASE_URL               # once
CLOUDFLARE_ACCOUNT_ID=<account id> npx wrangler@4 deploy
```

The submitted version is a second Worker (`wrangler.submitted.jsonc`) with its own
container and Neon database; `./deploy-submitted.sh` extracts the submitted commit
with `git archive`, builds it and deploys it.
