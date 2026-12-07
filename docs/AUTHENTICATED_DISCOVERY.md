# Authenticated Discovery v1

## Scope

This phase authenticates discovery advertisements and adds bounded in-process
replay tracking. It does not implement network transport, gossip propagation,
durable replay state, peer authorization, service health checks, or route proof.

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
The domain separator prevents this signature from being reused as a signature
for a different protocol message type.

## Receive rules

- Verify the Ed25519 signature and public-key-to-NodeKey binding first.
- Reject malformed or noncanonical service lists.
- Track the highest accepted sequence per origin.
- Reject a sequence less than or equal to the high-water mark as replay.
- Keep replay high-water marks after advertisement lease expiry.
- Bound replay-state entries to the configured remote-entry capacity.
- If replay state is full, fail closed for new origins; do not evict an origin's
  high-water mark merely to admit another peer.
- Continue to keep direct-neighbor observations separate from remote service
  advertisements.

## Persistence and restart limitation

The high-water map is currently in memory. A process restart loses replay
history. A production implementation must persist (origin, highest_sequence)
atomically before treating an advertisement as durably accepted, or use a
fresh session challenge/nonce protocol with explicit restart semantics. This
phase does not claim restart-safe replay protection.

## Trust limitations

A valid signature proves control of the private key corresponding to the
advertised public key and integrity of the signed fields. It does not prove
that the node is online, reachable, uncompromised, authorized to provide a
service, or telling the truth about capacity. Relays cannot turn an advertisement
into a direct-neighbor observation.

## Tests

Tests cover valid signatures, field tampering, key/identity mismatch, replay
after lease expiry, canonical service ordering, and bounded replay state.
