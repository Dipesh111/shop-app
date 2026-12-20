#!/usr/bin/env bash
# One-shot setup for a fresh Ubuntu VM (e.g. Oracle Cloud Always Free). Run as a sudo-capable user:
#   curl -fsSL <raw-url-of-this-file> | bash -s -- https://github.com/<you>/<repo>.git
set -euo pipefail
REPO_URL="${1:?usage: vm-bootstrap.sh <git-repo-url>}"

if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
fi

# Oracle Ubuntu images ship restrictive iptables rules: open the gateway port
sudo iptables -C INPUT -p tcp --dport 8080 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -p tcp --dport 8080 -j ACCEPT
command -v netfilter-persistent >/dev/null && sudo netfilter-persistent save || true
# (also add an ingress rule for TCP 8080 in the cloud provider's security list / NSG)

[ -d app ] || git clone "$REPO_URL" app
cd app
[ -f .env ] || printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)" > .env
sudo docker compose --profile infra up -d --build --wait
echo "Stack is up: http://$(curl -s ifconfig.me):8080"
