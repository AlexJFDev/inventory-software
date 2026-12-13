#!/usr/bin/env bash
# Runs ON THE SERVER, from the checkout. Pulls the latest main and restarts the API.
# Used as the forced command for the GitHub Actions deploy key (see the README).
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/inventory/repo}"
SERVICE="${SERVICE:-inventory-api}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8787/healthz}"

cd "$APP_DIR"
echo "Pulling latest main"
git pull --ff-only
echo "Restarting $SERVICE"
sudo -n systemctl restart "$SERVICE"

echo "Waiting for $HEALTH_URL"
for _ in {1..20}; do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    echo "Deployed $(git rev-parse --short HEAD); $SERVICE is healthy"
    exit 0
  fi
  sleep 1
done
echo "$SERVICE did not become healthy" >&2
journalctl -u "$SERVICE" -n 30 --no-pager >&2 || true
exit 1
