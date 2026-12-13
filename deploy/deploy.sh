#!/usr/bin/env bash
# Runs ON THE SERVER. Updates the API checkout to a commit and restarts the service.
# Intended to be the forced command for the GitHub Actions deploy key, so the key can
# do nothing else. See "Updating the API" in the README.
#
# Usage: deploy.sh <commit-sha>
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/inventory/repo}"
SERVICE="${SERVICE:-inventory-api}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8787/healthz}"

# With a forced command, the client's command arrives in SSH_ORIGINAL_COMMAND.
read -r _ sha _ <<<"${SSH_ORIGINAL_COMMAND:-deploy ${1:-}}"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "usage: deploy <40-char commit sha>" >&2; exit 2; }

cd "$APP_DIR"
git fetch --quiet origin main
git merge --ff-only "$sha"

sudo -n systemctl restart "$SERVICE"

for _ in {1..20}; do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    echo "deployed $sha; $SERVICE is healthy"
    exit 0
  fi
  sleep 1
done
echo "$SERVICE did not become healthy after restart" >&2
journalctl -u "$SERVICE" -n 30 --no-pager >&2 || true
exit 1
