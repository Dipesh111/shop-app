# Deploying the system under test on a free cloud

I could not create accounts or deploy from the build environment, so this is the exact path (about 20 minutes, most of it waiting).

## Option A - one free VM runs everything (recommended)

1. Push this project to a **public** GitHub repo.
2. Create an Oracle Cloud account (Always Free; needs a card for verification, no charge for Always Free resources). Oracle reduced the free Ampere A1 allowance to 2 OCPU / 12 GB in June 2026, which is plenty here.
3. Console -> Compute -> Create instance: image **Ubuntu 24.04**, shape **VM.Standard.A1.Flex** (2 OCPU, 12 GB; if capacity is unavailable try another availability domain/region, or the AMD micro shape is too small), add your SSH public key.
4. Advanced options -> Management -> **Cloud-init script**: paste `deploy/cloud-init.yaml` after replacing `REPO_OWNER/REPO_NAME`. The VM then installs Docker, opens port 8080 in its firewall, clones the repo, generates a `JWT_SECRET` and starts the stack.
5. Networking: add an **ingress rule** for TCP **8080** (source 0.0.0.0/0) to the VCN security list used by the instance. This step cannot be done by cloud-init.
6. Wait ~8-10 minutes (Docker image builds on first boot). Check `http://<vm-public-ip>:8080/api/health` - it must return `status: ok` with six services `up`.
7. Log in at `http://<vm-public-ip>:8080` with `qa_user` / `Password123!`.

Set `BASE_URL=http://<vm-public-ip>:8080` in `env/.env.qa` and run `TEST_ENV=qa npm run test:smoke`.

Redeploy after code changes: `ssh ubuntu@<ip> 'cd app && ./deploy/update.sh'` (or push to `main` when the GitHub deploy workflow secrets are set).

## Option B - managed Kafka and Postgres (Aiven free tier)

Free Aiven Kafka: 5 topics x 2 partitions, 250 KiB/s, 3-day retention, powers itself off when idle (reactivate it in the console). Free Aiven Postgres: 1 GB. Create both, create the five topics, put the connection values in `.env` (see README) and run `docker compose up -d --build --wait` (no `--profile infra`) on any Docker host.

## Security notes
The demo has public credentials and a test-only stock endpoint (`ENABLE_TEST_ENDPOINTS`). Keep the VM for test data only; set `ENABLE_TEST_ENDPOINTS=false` and change seeds before storing anything real. Postgres and Kafka are bound to the VM's localhost.
