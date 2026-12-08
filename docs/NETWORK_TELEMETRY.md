# Cross-project network telemetry contract

## Purpose

Give the operator one repeatable, evidence-based view of every project, machine, provider, and route without conflating code, deployments, and running processes.

## Observation classes

- **Observed:** directly returned by an authenticated provider API or authenticated node response, with timestamp and source.
- **Inferred:** derived from other observations; must name the derivation.
- **Unknown:** no current evidence. Never convert unknown to offline or healthy.

## Minimum node heartbeat

A node heartbeat should eventually contain:

- protocol/schema version
- stable node ID and role
- public-key fingerprint (never private key material)
- software version and source commit
- observed timestamp and monotonic uptime
- provider, region, hostname, observed public address, optional private address
- process health and bounded CPU/memory/disk summaries
- peer IDs and route summaries, not secrets or payloads
- queued/sent/received/acknowledged/failed counters
- last successful authenticated end-to-end test receipt

Addresses are observations, not identities. A changed IP must not silently change node identity.

## Security and privacy

- Authenticate heartbeats; bind them to enrolled node identity.
- Use TLS for remote collection and protect collector credentials server-side.
- Never accept a self-reported public IP as proof of identity.
- Bound message sizes, cardinality, retention, and update frequency.
- Do not collect payloads, private keys, bearer tokens, passwords, or unnecessary personal location data.
- Separate reachability from authorization and successful delivery.
- A relay custody receipt is not a final recipient acknowledgement.
- Expire stale observations and display their age.

## Operational loop

Discover → Check → Prove → Map → Repeat.

A node is **green** only after a fresh authenticated heartbeat and a successful identity check. A service is **green** only after a direct health check. A route is **green** only after a test payload is acknowledged by the intended receiver. Deployment success alone is never green application health.

## Current baseline

See `ops/network-status/inventory.json` for the verified snapshot captured 2026-12-08. That snapshot records two Render static sites, no returned Render Postgres/Key Value resources, empty queried Render metric series, and unknown Oracle/Oscar runtime state. It intentionally contains no guessed IP addresses.
