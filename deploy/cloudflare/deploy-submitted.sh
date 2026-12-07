#!/bin/sh
# Deploy the submitted version (feat/capacity-view at SUBMITTED) to
# capacity-submitted.hussein.raoufs.me, untouched: the commit is extracted
# with git archive, its web app built in the running Compose web container
# (same dependencies), and its API built into the container image.
#
# Needs: `make up` running, `npx wrangler@4 login`, CLOUDFLARE_ACCOUNT_ID,
# and once: `npx wrangler@4 secret put DATABASE_URL -c wrangler.submitted.jsonc`.
set -eu
SUBMITTED=f4f8913

here=$(cd "$(dirname "$0")" && pwd)
root=$(git -C "$here" rev-parse --show-toplevel)
out="$here/.submitted"

rm -rf "$out"
mkdir -p "$out"
git -C "$root" archive "$SUBMITTED" api web | tar -x -C "$out"

# Build the submitted web app with the Compose container's node_modules.
work=/var/tmp/capacity-submitted-web
(cd "$out" && tar -c web) | docker compose -f "$root/docker-compose.yml" exec -T web sh -c "
  rm -rf $work && mkdir -p $work && tar -x -C $work &&
  ln -s /app/node_modules $work/web/node_modules &&
  cd $work/web && npx vite build >/dev/null && tar -c dist"  | tar -x -C "$out/web"
docker compose -f "$root/docker-compose.yml" exec -T web rm -rf "$work"

cd "$here"
npx wrangler@4 deploy -c wrangler.submitted.jsonc
