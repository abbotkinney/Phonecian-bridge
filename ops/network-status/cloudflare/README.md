# Free Cloudflare telemetry deployment

This Worker replaces the always-on collector host and local JSON disk with Cloudflare Workers + D1. It is designed for the Cloudflare Workers Free plan; usage remains subject to Cloudflare's current limits and terms. No paid Render service or persistent disk is required.

## Files
- `src/index.ts`: HTTPS API, admin enrollment/revocation, authenticated heartbeats, admin snapshot.
- `schema.sql`: D1 schema.
- `wrangler.toml`: Worker/D1 binding template.

## Repeatable GitHub Actions deployment (recommended)

A guarded manual deployment workflow is available at `.github/workflows/deploy-phonecian-telemetry.yml`. It does not run on pushes and will not deploy until the required GitHub Actions repository secrets are configured.

Configure these secrets in the private repository's Settings → Secrets and variables → Actions:

- `CLOUDFLARE_API_TOKEN`: scoped to the intended account with Workers Scripts edit and D1 edit permissions.
- `CLOUDFLARE_ACCOUNT_ID`: the 32-character Cloudflare account ID.
- `PHONECIAN_TELEMETRY_D1_DATABASE_ID`: UUID of the D1 database named `phonecian-network-telemetry`.
- `PHONECIAN_ADMIN_TOKEN`: randomly generated secret of at least 32 characters. Keep it out of Git and chat.
- `PHONECIAN_TELEMETRY_DASHBOARD_ORIGIN`: exact HTTPS origin of the dashboard, with no path or trailing slash.

Create the D1 database once in Cloudflare (or via Wrangler), then save its database ID as the repository secret. The workflow validates the inputs, configures the local Wrangler file only inside the ephemeral GitHub runner, runs strict TypeScript checks and a Wrangler dry run, applies the idempotent schema remotely, deploys the Worker, and installs the admin token as a Worker secret. It does not print secrets or commit account-specific configuration. It does not enroll any machine.

Run it manually from GitHub → Actions → **Deploy Phonecian network telemetry (free Cloudflare)** → Run workflow. Do not enable billing upgrades; the workflow is designed for the free plan and will fail closed if required secrets are absent.

After deployment, verify `GET https://YOUR-WORKER.workers.dev/healthz`. Then use the status dashboard with the Worker origin and admin token to enroll the first node. The enrollment response contains a one-time node token; deliver it to the intended machine through a secure channel, not a public issue, commit, or chat transcript. A node is not live until its authenticated heartbeat appears as fresh in the dashboard.

## Deploy from Cloudflare dashboard (no local CLI required)

1. Create a D1 database named `phonecian-network-telemetry`.
2. Open its Console and execute the complete contents of `schema.sql`.
3. Create a Worker named `phonecian-network-telemetry`.
4. Deploy the contents of `src/index.ts` as the Worker entrypoint (Cloudflare dashboard supports editing/creating a Worker; for TypeScript modules use Wrangler or upload the project with Wrangler).
5. Bind the D1 database to the Worker using variable name `DB`.
6. Add secret `PHONECIAN_ADMIN_TOKEN` with a randomly generated secret of at least 32 characters. Do not put it in Git, a URL, or the dashboard source.
7. Set `ALLOWED_ORIGIN` to the exact HTTPS origin serving the Phonecian status dashboard. The dashboard must use the Worker URL as its API base (see dashboard configuration below).
8. Test `GET https://YOUR-WORKER.workers.dev/healthz`; expected response reports `status: ok` and `storage: cloudflare-d1`.

For CLI deployment (alternative), install Wrangler, run `npx wrangler d1 create phonecian-network-telemetry`, put the returned database ID into `wrangler.toml`, run `npx wrangler d1 execute phonecian-network-telemetry --remote --file=ops/network-status/cloudflare/schema.sql`, set the admin secret with `npx wrangler secret put PHONECIAN_ADMIN_TOKEN`, set `ALLOWED_ORIGIN`, then deploy from this directory with `npx wrangler deploy`. Never commit a real database ID if the repository is public? Database IDs are identifiers, not credentials, but keep environment-specific values out of shared config where practical.

## API

- `GET /healthz`: public process/storage-binding liveness (does not prove any node is alive).
- `POST /v1/admin/enroll` with admin bearer and JSON `{"node_id":"oracle-vps"}`: creates or rotates a distinct 256-bit node token. The raw token is returned once; only its SHA-256 hash is stored. Re-enrollment rotates the token and invalidates the previous one.
- `DELETE /v1/admin/nodes/{node_id}/token`: revokes a node token.
- `POST /v1/heartbeat`: node bearer required; accepts the existing collector heartbeat schema.
- `GET /v1/nodes` and `GET /v1/snapshot`: admin bearer required.

Cloudflare's `CF-Connecting-IP` is recorded as an edge-observed source address. It identifies the connecting network endpoint, which may be a NAT, VPN, or proxy—not necessarily the machine's unique public IP. Do not interpret it as proof of physical identity. Hostname and system metrics remain authenticated self-reported telemetry.

## Dashboard

Configure the status board's collector base URL to the Worker origin. Keep the admin token only in page memory. Never embed it in static JavaScript or localStorage. CORS is restricted to `ALLOWED_ORIGIN`; set it to the exact deployed dashboard origin.

## Security and limits

- Admin secret and node tokens are never stored in source code.
- Node tokens are stored only as SHA-256 hashes; token response is one-time.
- Admin can rotate a node token by enrolling the same ID again, or revoke it.
- Maximum 256 nodes; heartbeat body bounded to 8 KiB; strict field validation.
- Latest state is durable in D1; no local disk required.
- This implementation does not yet implement provider API inventory, independent host attestation, route probes, or end-to-end delivery receipts.
- Cloudflare free-tier quotas and service terms can change. Monitor Worker/D1 usage; requests that exceed free quotas may be limited or require a plan change. No paid upgrade is assumed or authorized.
\n## Free plan boundaries\n\nThe Worker Free plan currently allows 100,000 requests per day and a 10 ms CPU budget per request. D1 Free includes 500 MB per database and 5 GB total account storage, with daily row-read/write limits. Exceeding free D1 daily query limits pauses queries until reset; stored data is not deleted. Do not enable a paid plan or billing upgrade for this project. Keep an eye on usage in the Cloudflare dashboard. The recommended five-minute agent interval and 60-second dashboard polling are deliberately conservative; faster intervals or many dashboard viewers consume the free quota more quickly.\n