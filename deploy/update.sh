#!/usr/bin/env bash
# Redeploy the latest code on the VM:  ssh vm 'cd app && ./deploy/update.sh'
set -euo pipefail
git pull --ff-only
sudo docker compose --profile infra --profile tracing up -d --build --wait
