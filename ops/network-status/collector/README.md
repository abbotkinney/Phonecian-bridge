# Phonecian Network Telemetry Collector

A small Go standard-library service plus a Linux heartbeat agent. No third-party Go modules are required.

## What it does

- Accepts node heartbeats over HTTPS (TLS must be provided by the hosting platform or a trusted reverse proxy).
- Authenticates each node with a distinct bearer token.
- Records collector receive time and the transport peer address observed by the HTTP server.
- Persists the latest node records atomically to a local JSON state file.
- Exposes an admin-authenticated node snapshot.
- Serves the status board from the same origin.
- Never accepts or stores node-reported public IP addresses, payloads, private keys, or arbitrary labels.

The transport peer address may be a reverse proxy or platform gateway. It is explicitly **not** labelled as the node's public IP.

## Build and test

From this directory:

```sh
go test ./...
go build ./cmd/collector
go build ./cmd/agent
```

The agent currently targets Linux hosts with procfs (including typical Linux VPS hosts and Android/Termux environments with Go installed). For ARM64 Linux hosts, cross-compile the agent with `GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -o agent-arm64 ./cmd/agent`.

## Configure collector

Required:
- `PHONECIAN_ADMIN_TOKEN`: random secret, at least 32 characters.
- `PHONECIAN_NODE_TOKENS_JSON`: JSON object mapping stable node IDs to distinct random tokens, each at least 32 characters. Example shape: `{"mother":"REPLACE_WITH_RANDOM_SECRET_AT_LEAST_32_CHARS"}`.

Optional:
- `PORT` (default 8080)
- `PHONECIAN_STATE_FILE` (default `./data/network-status.json`)
- `PHONECIAN_STATIC_DIR` (default `./static`)

Generate tokens outside the repository and store them in the hosting provider's secret environment settings. Never commit them. Use HTTPS from the agent to the collector. The collector refuses to start without an admin token.

## Configure one node agent

Set these environment variables on the node:
- `PHONECIAN_COLLECTOR_URL=https://your-collector.example`
- `PHONECIAN_NODE_ID=mother`
- `PHONECIAN_NODE_ROLE=mother`
- `PHONECIAN_NODE_TOKEN=<the matching secret>`
- optional `PHONECIAN_NODE_VERSION` and `PHONECIAN_NODE_COMMIT`

Run once:

```sh
./agent -once
```

Or continuously every 30 seconds:

```sh
./agent -interval 30s
```

Do not put tokens in shell history, command-line flags, screenshots, or Git. Use a protected environment file or secret manager with restrictive permissions.

## API

- `GET /healthz`: unauthenticated process liveness only; does not prove node health.
- `POST /v1/heartbeat`: node bearer token required; returns 202 when accepted.
- `GET /v1/nodes`: admin bearer token required; returns node inventory.
- `GET /v1/snapshot`: admin bearer token required; returns the same snapshot.

Node status is `fresh` for up to 90 seconds after the last accepted heartbeat and `stale` afterwards. No record means never heard from. Unknown is not offline.

## Deployment\n\nThe no-paid-hosting deployment is Cloudflare Workers + D1. Follow [`ops/network-status/cloudflare/README.md`](../cloudflare/README.md). It provides HTTPS, durable database state, admin-controlled per-node token issuance/rotation/revocation, and a dashboard connection without an always-on paid VM or persistent disk.\n\nThe original Go collector remains available for self-hosted deployments where an operator supplies a host and durable storage. No Render paid service is required.\n\n## Evidence and limitations

- The collector's receive timestamp and HTTP transport peer are directly observed by the collector.
- The node's hostname, role, version, uptime, load, and memory are authenticated self-reported telemetry, not independent hardware attestation.
- The agent does not yet report public/private interface addresses, disk usage, peer routes, or delivery receipts.
- The collector does not yet poll GitHub/Render/Oracle APIs. Provider inventory remains a separate read-only integration task.
- Use a trusted TLS endpoint. Do not expose the service over plain public HTTP.
