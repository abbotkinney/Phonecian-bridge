# Zero-cost deployment: Phonecian Supervisor

The Supervisor API is designed for Cloudflare Workers Free + D1 Free. No Render paid service, paid disk, or paid VPS is required. Cloudflare's free tier has usage ceilings; when a daily D1 limit is reached, queries can fail until the limit resets. Keep telemetry compact and do not treat the free tier as unlimited.

## One-time Cloudflare setup

1. Sign in to the Cloudflare dashboard and create a D1 database named `phonecian-supervisor`.
2. Copy its database UUID from the D1 database details page.
3. Create a Cloudflare API token with the minimum account permissions needed to edit Workers Scripts and D1. Restrict it to the intended account.
4. Copy the Cloudflare account ID from the account overview.

## Add GitHub Actions secrets

In this repository, open Settings → Secrets and variables → Actions and add:

- `CLOUDFLARE_API_TOKEN`: the scoped Cloudflare API token.
- `CLOUDFLARE_ACCOUNT_ID`: the 32-character Cloudflare account ID.
- `PHONECIAN_D1_DATABASE_ID`: the D1 database UUID.
- `PHONECIAN_SUPERVISOR_ADMIN_TOKEN`: a random secret of at least 32 characters; it is installed into the Worker by the deploy workflow.

Do not put these values in source code, issues, chat, or commit history.

## Deploy

Open Actions → **Deploy Phonecian Supervisor (free Cloudflare)** → Run workflow. The workflow validates the IDs, binds the D1 database, applies the idempotent schema, and deploys the Worker.

After it completes, open the Worker URL and verify `GET /healthz` returns JSON with `status: "ok"`. This proves the Worker responds; it does not yet prove any worker machines are enrolled or that a real resource adapter is connected.

## Admin token and browser dashboard

The deploy workflow installs `PHONECIAN_SUPERVISOR_ADMIN_TOKEN` as a Worker secret from the GitHub Actions secret. The operator dashboard is bundled as a static asset at the Worker's root (`/`), so it uses the same HTTPS origin as the API and does not need cross-origin access. Open the Worker URL after deployment. The admin token stays in the page's memory only; do not save it in browser storage.

The API is deny-by-default. Register a worker, register a resource, then issue the exact scope grant before the worker can acquire a lease. Worker tokens are displayed once and only their hashes are stored.\n\nThe additive resource envelope is installed by the same idempotent `schema.sql`. It defaults to disabled. To activate it: register the canonical worker; bind its already-enrolled telemetry node ID with `PUT /v1/supervisor/worker-node-bindings/{worker_id}`; assign bounded per-worker limits with `PUT /v1/supervisor/workers/{worker_id}/limits`; then explicitly enable the global policy with `PUT /v1/supervisor/resource-policy`. The API and D1 triggers reject leases that lack an enabled limit record and telemetry binding while this envelope is active. A binding is operator-attested and does not prove a fresh heartbeat.

## What is and is not enforced

- D1 enforces active-worker, per-project, resource-capacity, daily energy-credit, per-worker energy-credit, scope, and lease-duration limits for workers that use the lease API.
- Energy credits are estimates, not measured joules or kWh.
- Grants are metadata until a real database/compute/storage adapter checks leases before allowing access.
- CPU/memory values are aggregate scheduling ceilings only. They are not operating-system CPU or memory quotas. Configure provider/host resource limits separately.\n- Daily runtime is reserved by requested lease TTL at admission, not measured actual runtime; early release does not refund the reservation.
