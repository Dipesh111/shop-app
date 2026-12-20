# Shop app (system under test)

Event-driven demo shop: seven Node.js microservices, Postgres and Kafka. Owned by the **dev team**.
The automated tests live in a separate repository: **dipesh111/pw-framework** (QA team).

| Service | Port | Role |
|---|---|---|
| gateway | 8080 | Serves the UI and routes API calls |
| auth, inventory, order, payment, notification, trace | 8081-8086 | Business services (internal) |
| Postgres 16 | 5432 (localhost only) | One schema per service |
| Kafka (KRaft) | 29092 (localhost only) | Events between services |
| Jaeger (optional) | 16686 (localhost only) | OpenTelemetry traces |

## Run locally

```
docker compose --profile infra up -d --build --wait
# UI + API: http://localhost:8080      health: http://localhost:8080/api/health
docker compose --profile infra --profile tracing --profile tools down -v
```

Demo users: `qa_user`, `locked_user` (password `Password123!`).

## Pipelines (GitHub Actions)

| Workflow | When | What |
|---|---|---|
| `ci.yml` | pull request / any branch except main | Syntax + compose checks, boots the full stack on the runner, then **checks out the test repo and runs the whole automation suite** against it |
| `deploy.yml` | push to `main` (backend, compose or deploy files) | Redeploys the VM over SSH, then the **test stage** runs the suite (smoke by default, full on request) against the live system |

Secrets (repo settings): `VM_HOST`, `VM_USER`, `VM_SSH_KEY`, `BASE_URL`. Optional: `TEST_REPO_TOKEN` (only if the test repo is private).
Edit `TEST_REPO` at the top of both workflows if the test repository has a different name.

## What is public, what is not

- **Public on the VM:** port 8080 only (UI + API).
- **Not public:** Postgres, Kafka, Jaeger and Kafka UI listen on `127.0.0.1` of the VM. Testers reach them through an SSH tunnel, which the pipelines open for you:

```
ssh -i <key> -N -L 15432:localhost:5432 -L 29092:localhost:29092 -L 16686:localhost:16686 ubuntu@<vm-ip>
```

## Deploy to a free VM

See `deploy/cloud-init.yaml` (Oracle Cloud Always Free, Ubuntu 24.04, must have a public IPv4 address).

Happy learning!!

CI demo change.
