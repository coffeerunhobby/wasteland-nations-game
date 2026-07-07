#!/usr/bin/env bash
# Redeploy the WN dev environment on the dev host (https://example.com).
#
# Pulls the latest `dev`, rebuilds the wn-web image, restarts it behind the
# existing Cloudflare Tunnel, and verifies it actually serves. Idempotent and
# safe to re-run; Docker only rebuilds layers whose inputs changed.
#
#   cd /opt/wasteland-nations && ./deploy/redeploy.sh
#
set -euo pipefail

# --- locate the repo root (this script lives in <repo>/deploy) ----------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

COMPOSE_FILE="docker-compose.deploy.yml"
SERVICE="wn-web"
NET="cloudflare_default"
URL="https://example.com"

log()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# --- 1. pull latest dev -------------------------------------------------------
BRANCH="$(git branch --show-current)"
[ "$BRANCH" = "dev" ] || log "WARNING: on '$BRANCH', not 'dev' — deploying it anyway."
log "Pulling latest on $BRANCH…"
BEFORE="$(git rev-parse --short HEAD)"
git pull --ff-only
AFTER="$(git rev-parse --short HEAD)"
if [ "$BEFORE" = "$AFTER" ]; then
  echo "  already at $AFTER — rebuilding anyway (picks up any local edits)"
else
  echo "  $BEFORE → $AFTER"
fi

# --- 2. build + (re)start -----------------------------------------------------
log "Building & starting $SERVICE…"
docker compose -f "$COMPOSE_FILE" up -d --build

# --- 3. verify the origin responds on the tunnel's network --------------------
# (the host can't resolve container names; check from inside cloudflare_default)
log "Verifying $SERVICE on '$NET'…"
docker run --rm --network "$NET" curlimages/curl:latest \
  -fsS -o /dev/null -w '  origin: HTTP %{http_code}\n' "http://$SERVICE/" \
  || fail "$SERVICE did not respond — inspect: docker logs $SERVICE"

# --- 4. verify the public URL (best-effort; depends on the CF route) ----------
log "Checking public URL…"
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$URL/" || true)"
case "$CODE" in
  200) echo "  $URL → HTTP 200 ✅" ;;
  000|"") echo "  $URL → no response (offline? CF route missing?) — origin is fine regardless" ;;
  *)   echo "  $URL → HTTP $CODE (check the Cloudflare Tunnel route)" ;;
esac

log "Done — deployed $AFTER."
