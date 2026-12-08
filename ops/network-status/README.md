# Phonecian Network Status Board

A portable, credential-free, cross-project infrastructure inventory. It deliberately separates repository existence, deployed static sites, and verified running services.

## Open it

Serve this directory with any static file server and open `index.html`. The page fetches the adjacent `inventory.json`; opening the HTML directly with `file://` may be blocked by browser file-origin rules.

No build step, package manager, backend, API token, or cloud secret is required.

## Files

- `index.html`: status board UI and filters.
- `inventory.json`: point-in-time inventory snapshot. Update only from attributable observations.
- `collector/`: Go heartbeat collector, Linux node agent, Dockerfile, tests, and deployment instructions.

## Status meanings

- `live_static`: provider reports a successful live static-site deployment. This does **not** prove an application daemon, database, or peer network is alive.
- `code_only`: repository/source is confirmed; a running process is not.
- `unknown`: no current evidence. It does not mean offline.
- `not_found`: the queried provider workspace returned no resource of that type.

Green must be reserved for a direct authenticated health check plus identity verification. The current static deployments are amber/blue-equivalent "live static deployment" because only deployment state is confirmed.

## Update loop

1. Query provider inventory and deployment state.
2. Run an application-level health check.
3. Record hostname and IP only when the provider or host directly reports them; record the observation time and source.
4. Verify a node heartbeat and authenticated end-to-end test receipt.
5. Update `inventory.json` and commit the snapshot.
6. Keep missing data explicitly null/unknown.

Never put API keys, bearer tokens, SSH keys, private keys, payloads, user data, or secret URLs in this directory. Do not embed provider credentials in browser JavaScript. The Go collector now runs server-side when deployed; its admin token is entered into the live dashboard at runtime and held in page memory only. Node tokens remain on the enrolled machines and in the collector's secret environment configuration. See `collector/README.md`.

## Current limitations

- Repository/provider inventory remains a point-in-time snapshot. The Live node heartbeats panel polls the collector every 15 seconds when this page is served from the collector and an admin token is supplied.
- No provider credentials are stored or used by this page.
- Render returned no metric data points for request count, latency, or instance count in the inspected time range.
- No Oracle VPS IP/heartbeat, Oscar daemon heartbeat, or authenticated end-to-end delivery receipt has been verified.
- IPFS/Pinata/Filebase adapter source is not proof of a live provider connection.
