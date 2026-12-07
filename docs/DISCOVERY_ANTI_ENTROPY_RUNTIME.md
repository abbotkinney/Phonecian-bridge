# Discovery anti-entropy comparison

This module computes bounded, deterministic inventory reconciliation actions
for two Phonecian peers after a partition.

## Contract

Each inventory is a strictly sorted list of unique `(origin NodeKey, highest
sequence)` entries. Inputs exceeding the caller's configured maximum, duplicate
origins, or noncanonical ordering are rejected.

For each origin in the union:

- Local sequence newer: `Offer` the local sequence, but only if the caller
  still possesses that exact live origin-signed advertisement.
- Remote sequence newer or unknown locally: `Request` that exact sequence.
- Equal sequences: `Equal`, with no transfer.

The helper returns deterministic actions; it does not open a connection, send
inventory, fetch payloads, authenticate a transport session, or admit a service.

## Security and recovery invariants

- Inventory entries are hints, not signed advertisement payloads.
- A requested payload must be independently decoded and origin-signature
  verified by the existing peer-exchange receive path.
- Durable per-origin sequence high-water marks remain authoritative.
- A relay cannot renew an origin lease by replaying an old statement.
- An expired local advertisement cannot be reconstructed from its high-water
  mark. The origin must publish a newer signed sequence.
- Inventory exchange must be bounded by a per-session byte budget and timeout
  in the future transport adapter.

## Remaining work

This is the deterministic comparison primitive only. A complete implementation
still needs authenticated inventory framing, pagination/cursors, signed
withdrawals or tombstones, request/response transport, rate/fairness scheduling,
and integration tests across real partition/reconnect sessions.
