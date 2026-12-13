#!/usr/bin/env bash
# Runs ON THE SERVER, from the checkout. Pulls the latest main and restarts the API.
# Used as the forced command for the GitHub Actions deploy key (see the README).
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/inventory-software}"
SERVICE="${SERVICE:-inventory-api}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8787/healthz}"

cd "$APP_DIR"
git pull --ff-only
sudo -n systemctl restart "$SERVICE"

for _ in {1..20}; do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    echo "deployed $(git rev-parse --short HEAD); $SERVICE is healthy"
    exit 0
  fi
  sleep 1
done
echo "$SERVICE did not become healthy after restart" >&2
journalctl -u "$SERVICE" -n 30 --no-pager >&2 || true
exit 1
