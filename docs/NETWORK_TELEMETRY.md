# Cross-project network telemetry contract

## Purpose

Give the operator one repeatable, evidence-based view of every project, machine, provider, and route without conflating code, deployments, and running processes.

## Implemented collector v1

The standalone Go service and Linux agent live in `ops/network-status/collector/`.

- Collector endpoints: `GET /healthz`, `POST /v1/heartbeat`, `GET /v1/nodes`, `GET /v1/snapshot`.
- Each node has a distinct bearer token; the operator has a separate admin token.
- Secrets are supplied through environment variables / provider secret settings, never committed or embedded in the browser.
- The dashboard asks for the admin token, keeps it in page memory only, polls every 15 seconds, and clears it on disconnect or authentication failure.
- Heartbeats are persisted atomically to a local JSON file.
- Freshness window is 90 seconds; older records become stale.
- Linux agent reports stable configured node ID, role, hostname, version, commit, uptime, one-minute load, and memory-used percentage.
- Collector timestamps the received heartbeat and records the transport peer address observed by its HTTP server.

## Observation classes

- **Observed:** directly returned by an authenticated provider API or authenticated node response, with timestamp and source.
- **Inferred:** derived from other observations; must name the derivation.
- **Unknown:** no current evidence. Never convert unknown to offline or healthy.

The collector's `transport_peer` is the address of the network peer that connected to the HTTP server. Behind a hosting reverse proxy this may be the proxy, not the node's public IP. It must not be displayed or used as the node's public address.

Node hostname, role, version, uptime, load, and memory are authenticated self-reported telemetry, not independent hardware attestation. The collector does not accept node-reported public IPs.

## Minimum node heartbeat — implemented subset

- stable configured node ID and role
- software version and source commit
- observed collector receive time and host-reported uptime
- hostname
- Linux load average and memory usage
- collector-observed transport peer
- authenticated node token and freshness status

## Not yet implemented

- Oracle/Render/GitHub provider API polling
- trusted public/private interface address discovery and verification
- peer route graph, latency probes, delivery receipts and acknowledged test messages
- CPU/disk telemetry, per-service health probes and signed node public-key identities
- remote deployment, token provisioning, TLS/DNS configuration, and persistent-disk attachment

## Security and privacy

- Use HTTPS from agent to collector; hosting TLS must be active.
- Authenticate heartbeats and admin reads with separate secrets.
- Use one random token per node, at least 32 characters.
- Bound request size, node count, header size and HTTP timeouts.
- Never collect payloads, private keys, bearer tokens, passwords, or unnecessary personal location data.
- The admin snapshot includes transport-peer addresses; keep it access-controlled.
- Persisted local state is not automatically encrypted. Use encrypted provider storage or an encrypted disk for sensitive deployments.
- The collector is single-process/single-writer and has no distributed consensus.

## Operational loop

Discover → Check → Prove → Map → Repeat.

A node is **green** only after a fresh authenticated heartbeat and an identity check. A route is **green** only after a test payload is acknowledged by the intended receiver. Deployment success alone is never green application health.
