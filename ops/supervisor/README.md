# Phonecian Supervisor — resource governor v1

The Supervisor is the only control plane allowed to issue worker leases and record capability grants. Workers request bounded, expiring leases; they do not choose their own permissions, raise caps, or create resources. The Supervisor is deliberately separate from Oscar, Venice Bridge/Voice, and Chirp Bridge.

## Operating rules

1. **Deny by default.** A worker has no resource access until an operator registers it, registers a resource, and grants an exact scope.
2. **Hard caps, not suggestions.** The canonical D1 policy enforces a global active-worker cap, per-project cap, daily energy-unit budget, per-worker daily cap, resource capacity cap, and maximum lease lifetime. An additive resource envelope can additionally cap worker count, aggregate CPU millicores, aggregate memory, and reserved daily runtime.
3. **Leases expire.** Every grant to use a resource is time-limited. Workers must request a new lease to continue.
4. **Least privilege.** Grants bind one worker to one resource and one scope, such as `db:read`, `db:write`, `compute:run`, `storage:read`, or `network:send`.
5. **Revoke quickly.** Operators can disable a worker, resource, or grant. New leases are denied immediately.
6. **Account for energy.** Each lease declares bounded `energy_units`; the ledger enforces daily budgets. Units are abstract scheduling credits, not measured joules or kWh. A future host/provider adapter must report actual CPU time, bytes, storage, and power telemetry to calibrate the estimates.
7. **No credential hoarding.** The Supervisor stores hashed worker tokens and permission metadata, never database passwords, cloud API keys, SSH keys, or provider secrets. Real resource access must be supplied through explicitly granted service bindings or secret-manager integrations, outside the policy database.

## Initial conservative policy

| Limit | Initial cap |
|---|---:|
| Concurrent active workers globally | 2 |
| Concurrent workers per project | 1 |
| Daily energy budget | 100 units |
| Per-worker daily energy | 25 units |
| Maximum lease duration | 300 seconds |
| Resource capacity | Explicitly set per resource |

These are conservative starting defaults, not physical energy measurements. The operator may tighten them. Raising a cap requires an explicit admin policy change and must never happen automatically in response to worker demand.

## Additive Oscar resource envelope

The existing worker, grant, lease, energy-ledger, and audit tables remain the sole authority. `schema.sql` adds idempotent tables for a conservative resource envelope and an explicit telemetry-node-to-worker binding; it does not create a second grant ledger. The envelope defaults to **disabled** so existing lease behavior is unchanged until an operator explicitly enables it. Its hard ceilings are 3 workers, 250 aggregate millicores, 256 MB aggregate memory, and 900 reserved runtime seconds per UTC day. Each enabled worker must have an explicit limit record and a unique telemetry-node binding before it can acquire a lease while the envelope is enabled. Runtime is reserved at lease issuance and is not refunded on early release; it is a conservative scheduling budget, not measured CPU time.

Read/report scopes `telemetry:read`, `artifact:read`, and `health:report` are accepted as exact grant scopes. They do not authorize execution.

## Deploy

This is a Cloudflare Worker + D1 control plane, designed for the free tier. It does not require Render paid compute or a persistent disk.

1. Create a D1 database named `phonecian-supervisor`.
2. Run `schema.sql` in its SQL Console.
3. Create a Worker named `phonecian-supervisor` and deploy `src/index.ts` with Wrangler.
4. Bind the D1 database as `DB`.
5. Set `PHONECIAN_SUPERVISOR_ADMIN_TOKEN` as a Worker secret (random, at least 32 characters).
6. Set `ALLOWED_ORIGIN` to the exact HTTPS origin of the operator dashboard, if browser access is used.
7. Test `GET /healthz`; then use admin endpoints to register workers/resources and issue grants.

## API

Admin bearer:
- `GET /v1/supervisor/resource-policy` and `PUT /v1/supervisor/resource-policy` — inspect or explicitly enable/update the additional hard resource envelope (limits cannot exceed 3 / 250 millicores / 256 MB / 900 seconds per day).
- `PUT /v1/supervisor/workers/{worker_id}/limits` — assign that registered worker's bounded CPU, memory, and daily runtime allocation.
- `PUT /v1/supervisor/worker-node-bindings/{worker_id}` — bind one enrolled telemetry node ID to one canonical Supervisor worker; this is an operator-attested mapping, not proof of live identity. `DELETE` the same path to unbind.
- `GET /v1/supervisor/policy`
- `PUT /v1/supervisor/policy` — complete policy replacement; all caps are validated.
- `POST /v1/supervisor/workers` — register or rotate a worker token; returned once.
- `POST /v1/supervisor/resources` — register/update a resource and capacity cap.
- `POST /v1/supervisor/grants` — grant an exact scope.
- `DELETE /v1/supervisor/grants/{worker_id}/{resource_id}/{scope}` — revoke a grant.
- `GET /v1/supervisor/status` — policy, active leases, and daily energy totals.
- `POST /v1/supervisor/workers/{worker_id}/disable` — disable a worker.

Worker bearer:
- `POST /v1/supervisor/leases` — request resource, scope, capacity units, energy units, and TTL. The database performs the grant and cap checks in the lease insert; a denied request returns 403/429.
- `POST /v1/supervisor/leases/{lease_id}/release` — release a worker's lease.

## Important boundary

A capability grant is an authorization record, not a magic connection to a database or cloud account. No real provider credentials are present in this implementation. A database connector, compute adapter, or energy/usage meter must be explicitly bound and separately authorized before the Supervisor can actually operate that resource. The Supervisor cannot discover, assume, or escalate permissions.

The resource envelope governs cooperating workers that request and obey leases. It does not impose operating-system CPU or memory quotas. The telemetry binding is a registry association only; it does not itself grant capabilities or create a worker. They are not an OS/container CPU quota and cannot stop an unmodified process from consuming resources directly. Before connecting real resources, route access through a lease-checking adapter and do not hand raw credentials to worker processes. Platform-level CPU/memory limits must also be configured at the host/provider layer.

## Evidence

The policy and lease tables are durable in D1. The API reports issued/released leases and abstract energy-unit accounting. Until a real resource adapter is connected, this proves scheduling decisions—not that a database query, compute task, or physical energy saving occurred.


## Signed Kernel execution grants (experimental v0.1)

The additive migration `migrations/0002_execution_grants.sql` creates a disabled-by-default execution-grant policy, operation profiles, fencing epochs, and a revocable grant ledger. `migrations/0003_execution_grant_consumption.sql` adds atomic one-time consumption for grants created by 0002. The canonical `schema.sql` includes the complete latest tables for fresh installs.

**Safety defaults:** execution policy starts disabled; v0.1 only permits explicitly registered `low` risk profiles; an execution grant requires an active worker lease with exact `compute:run` scope and an operator-bound telemetry node ID; each grant binds the exact machine/resource/operation/parameter digest/adapter/version and expires no later than its lease. Issuing a newer grant for the same resource+machine advances a fencing epoch and makes older grants fail status checks.

### Additional secrets

Configure these Worker secrets/vars before enabling the feature:

- `PHONECIAN_SUPERVISOR_ED25519_PKCS8`: base64-encoded PKCS#8 Ed25519 private key DER (secret).
- `PHONECIAN_SUPERVISOR_ED25519_PUBLIC_KEY`: base64-encoded 32-byte raw Ed25519 public key.
- `PHONECIAN_SUPERVISOR_ED25519_KEY_ID`: stable key identifier, e.g. `phonecian-ed25519-2026-01`.

The public key is served at `GET /.well-known/phonecian-execution-key`. Never place the private key in the database, repository, logs, or client configuration. Keep old public keys available to verifiers until every grant signed by them has expired or been revoked.

### Additional API

Admin bearer:
- `GET /v1/supervisor/execution-policy`
- `PUT /v1/supervisor/execution-policy` with `{ "enabled": true, "max_ttl_seconds": 60 }` (only after keys and migration are configured).
- `POST /v1/supervisor/execution-profiles` with `worker_id`, `resource_id`, exact `operation`, `adapter_id`, `adapter_version`, and `risk_ceiling: "low"`.
- `DELETE /v1/supervisor/execution-profiles/{worker_id}/{resource_id}/{operation}`
- `DELETE /v1/supervisor/execution-grants/{grant_id}`

Worker bearer:
- `POST /v1/supervisor/execution-grants` with `lease_id`, `operation`, `parameters_digest` (full `sha256:` plus 64 lowercase hex digits), and `ttl_seconds`.
- `GET /v1/supervisor/execution-grants/{grant_id}/status` for live revocation, consumption, lease, profile, worker/resource and fencing-epoch status.
- `POST /v1/supervisor/execution-grants/{grant_id}/consume` atomically consumes a grant once after rechecking current lease, worker, resource, node binding, profile, policy and fencing epoch. A consumed grant can never become active again.

The signed payload uses deterministic field ordering shared with the Rust verifier. Grant consumption is durable in D1 and atomic; local replay journals provide an additional fail-closed layer. The worker does not choose its machine identity, resource, adapter, or risk ceiling: these are derived from the operator-bound node identity, active lease and registered execution profile. This experimental path does not yet authorize medium/high-risk or physical actuator operations.

### Migration and activation

1. Back up D1.
2. Apply `migrations/0002_execution_grants.sql` and then `migrations/0003_execution_grant_consumption.sql` to an existing installation. Fresh installs get the complete schema, including `consumed_at`, from `schema.sql` and must not re-run additive migrations.
3. Configure the Ed25519 secrets and verify the public-key endpoint.
4. Register a worker, resource, telemetry-node binding, and existing `compute:run` grant.
5. Create an active lease.
6. Register an exact low-risk execution profile.
7. Only then explicitly enable the execution policy.
8. Verify signature and status from a test client before connecting a machine adapter.

No deployment or D1 migration has been performed by this repository change.
