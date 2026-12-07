# Discovery Advertisement State

## Purpose

This phase adds a bounded, deterministic local state primitive for remembering
peer-originated discovery advertisements. It is deliberately separate from
physical neighbor observations and from the simulator's shared link table.

## Trust boundary

An advertisement is an untrusted hint until a future authenticated discovery
wire format and verifier are specified. The cache does not authenticate the
origin, prove that a service is reachable, or establish a direct physical link.
The `learned_from` field records which peer supplied the hint; it is not proof
that the origin authored it.

## Update rules

- Each origin has one current cached advertisement.
- Sequence numbers are compared only within that origin.
- Lower sequence numbers are stale; equal sequence numbers are duplicates.
- A newer sequence replaces the prior entry while its local lease is live.
- Leases are measured from local receipt ticks, not remote wall-clock values.
- Zero-length leases and self-originated advertisements are rejected.
- The remote cache has a fixed entry limit and never grows without bound.
- Direct neighbors are recorded separately from remote advertisements.
- A remote advertisement can never create a direct-neighbor observation.

## Deliberate non-goals

This is not yet a gossip protocol. It does not define packet encoding, signatures,
MACs, replay protection across restarts, peer authentication, propagation,
withdrawal messages, convergence, or transport adapters. Do not treat cached
service hints as authorization or as proof of end-to-end reachability.

## Tests

The unit tests cover separation of remote hints from direct neighbors, sequence
ordering, duplicate/stale rejection, lease expiry, bounded capacity, self-origin
rejection, and direct-neighbor removal.
