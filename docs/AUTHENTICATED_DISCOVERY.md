# Authenticated Discovery v1

## Scope

This phase authenticates discovery advertisements and provides both an
in-memory receiver and an opt-in persistent receiver. It does not implement
network transport, gossip propagation, peer authorization, service health
checks, or route proof.

## Identity binding

Each origin is an Ed25519 public key. The compact 128-bit NodeKey is the first
16 bytes of SHA-256(public_key). This is a routing/cache identifier, not a
replacement for the full public key in security decisions.

## Signed canonical statement

The signed byte string is exactly:

1. ASCII domain separator `PHONECIAN-DISCOVERY-ADVERTISEMENT-V1`
2. 32-byte Ed25519 public key
3. 16-byte NodeKey
4. 8-byte little-endian sequence number
5. 4-byte little-endian lease ticks
6. 1-byte service count
7. For each service in strictly increasing service_id order: 2-byte little-endian
   service_id, then 1-byte capacity class

The signature is Ed25519 over the complete byte string. Service lists are
limited to 32 entries, must be strictly sorted, and lease_ticks must be nonzero.

## Receive rules

- Verify the Ed25519 signature and public-key-to-NodeKey binding first.
- Reject malformed or noncanonical service lists.
- Reject a sequence less than or equal to the origin's high-water mark.
- Keep replay high-water marks after advertisement lease expiry.
- Bound replay-state entries to the configured capacity; fail closed when full.
- Keep direct-neighbor observations separate from remote service advertisements.

## Persistent replay store

`ReplayStore` stores a bounded, sorted snapshot of (NodeKey, highest sequence)
records. Updates write a temporary file, sync it, atomically rename it over the
snapshot, and sync the parent directory before changing in-memory state. The
snapshot includes a SHA-256 checksum to detect accidental corruption; this is
not a keyed integrity mechanism.

`PersistentAuthenticatedDiscovery` verifies the advertisement, checks the
persisted high-water mark, persists the new sequence, and only then admits the
advertisement to its in-memory discovery table. Storage errors fail closed.
Expired advertisements are removed from the live table, but their persistent
high-water marks remain.

The store is single-writer: one process must own the path. It is not a
multi-process database. If the state file is missing, a new empty store is
created; operators must therefore protect the state directory from deletion
or rollback. A local attacker able to replace the file can roll back replay
protection. Production deployment needs OS-level file permissions, backup and
restore policy, and potentially hardware-backed monotonic state.

## Trust limitations

A valid signature proves control of the private key corresponding to the
advertised public key and integrity of the signed fields. It does not prove
that the node is online, reachable, uncompromised, authorized to provide a
service, or telling the truth about capacity. Relays cannot turn an
advertisement into a direct-neighbor observation.

## Tests

Tests cover signature validation, field tampering, identity mismatch,
canonical service ordering, bounded replay state, durable reopen, replay after
restart, and corrupt-state fail-closed behavior.
