# Phonecian Control-Plane Integration Contract

**Status:** additive integration specification; not a deployment or a claim of live enforcement.

## Authority boundaries

Phonecian keeps one authority for each responsibility. These are complementary layers, not competing supervisors.

| Concern | Canonical owner | What it decides | What it does not prove |
|---|---|---|---|
| Peer identity, signed messages, replay admission | `phonecian-core` | Whether protocol records are authentic, bounded, and admissible | That a peer is physically trustworthy or currently reachable |
| Node liveness and host observations | Telemetry contract; Go collector or Cloudflare D1 backend | Last authenticated heartbeat and reported host state | Independent host attestation, public IP identity, or task execution |
| Cross-machine resource authorization | `ops/supervisor` (D1) | Worker/resource/scope grants, expiring leases, global/project caps, energy-credit budgets, audit | OS-level CPU/memory isolation or successful provider operations |
| Local queue ordering and local capacity allocation | Oscar `resource_supervisor` + `work_scheduler` | Which bounded local work request is eligible and when | Remote authorization, real process launch, or measured energy |
| Durable local Oscar scheduler state | Oscar `durable_oscar` | Crash-safe local queue/grant accounting | Multi-host consensus or distributed locking |
| Data-table bytes | OSCTABLE container | Fixed-width table integrity and decoding | Publisher identity or authorization |

## Required execution sequence

A future worker adapter must follow this order:

1. **Authenticate the peer** using the Phonecian identity/session layer. Transport addresses are observations, not identities.
2. **Check local admission** with Oscar's bounded queue and local resource allocator. Reject work that exceeds locally allocatable CPU, memory, storage, energy reserve, queue, or lease limits.
3. **Obtain remote authorization when crossing a managed resource boundary.** The worker requests a D1 Supervisor lease for the exact worker, resource, scope, capacity, energy credits, and TTL. A local Oscar grant is not a substitute for this lease.
4. **Validate both grants at the adapter boundary** immediately before access. No raw provider credential is handed to the worker. The adapter owns the credential and checks the current lease and scope.
5. **Apply host enforcement** where available (for example, cgroups/container limits). D1 lease limits and Rust accounting are not OS quotas.
6. **Execute only the declared operation**, bounded by byte/time limits. Report observed usage separately from requested or allocated usage.
7. **Write a receipt** with work ID, worker ID, resource ID, lease ID, operation result, byte counts, timestamps, and evidence class. A receipt must distinguish attempted, accepted, completed, and independently verified.
8. **Release the D1 lease and local grant** on completion. Expiry/restart recovery must reconcile grants against actual worker processes before any new dispatch.

If any required check is unavailable, expired, ambiguous, or denied, fail closed for the external operation. Locally queued work may remain queued under its bounded retention policy.

## Canonical telemetry contract

The Go collector and Cloudflare D1 Worker are backend implementations of the same heartbeat contract, not separate protocols.

Required conformance cases before calling either backend interchangeable:

- Valid authenticated heartbeat is accepted and updates the node's last-received observation.
- Missing, invalid, revoked, or wrong-node token is rejected.
- Oversized and malformed bodies are rejected without partial writes.
- Enrollment without heartbeat remains `unknown`, not `fresh` or `offline`.
- Freshness threshold and stale transition match the documented API contract.
- Snapshot fields and null/unknown semantics match.
- Token rotation invalidates the prior token; revocation prevents later heartbeat acceptance.
- Source IP is labelled as collector/edge-observed transport peer, never asserted to be the machine's unique public IP.

The local Go collector remains the offline/reference backend. Cloudflare D1 is an optional hosted backend. The dashboard consumes the shared API contract and must not contain admin or node credentials in source, local storage, URLs, or committed inventory.

## Database boundaries

Keep telemetry and resource governance logically separate:

- Telemetry database: node inventory, token hashes, heartbeat observations.
- Supervisor database: workers, resources, exact-scope grants, leases, energy-credit ledger, policy, and audit.
- Oscar local durable state: bounded work queue and local allocation snapshots.

Do not create a second `worker_grants` authority in the telemetry database. A future explicit mapping between a telemetry node and a Supervisor worker may be stored as a reference, but the D1 Supervisor remains the sole authority for cross-machine resource grants and leases. Mapping is administrative identity association; it does not itself grant capabilities.

## Wire-format continuity

Do not merge unrelated binary formats or infer shared versions:

- `PHNX`: discovery advertisement.
- `PHNI`: signed inventory page.
- `PHNRPL01`: local replay snapshot.
- `OSCTABLE`: fixed-width data-table container.
- `PHNOSC01`: Oscar local scheduler snapshot.

The resource-vector wire encoding remains **OPEN**. The current documentation's 4-byte budget slot conflicts with the proposed 8-byte vector and the Rust model's logical fields. No production encoder, decoder, or version freeze may be added until exact field widths, endian, reserved values, extension rules, and golden vectors are agreed. Preserve existing data and references; add a versioned manifest/codec beside them.

## Release gates

A capability may be described as operational only when the corresponding evidence exists:

1. CI tests pass for the exact commit.
2. Database migration applies cleanly to an empty database and an existing prior-version database.
3. Authenticated integration test exercises the API and checks persistence after restart.
4. At least one real enrolled node sends a heartbeat; the resulting record is independently read back.
5. A real adapter performs a least-privilege operation under a valid lease and rejects the same operation after expiry/revocation.
6. Host-level limits and usage telemetry are verified independently.
7. No deployment, paid resource, account permission, or credential is created implicitly by a code merge.

Until these gates pass, report the feature as implemented in code, CI-tested, or awaiting deployment—never as live.
