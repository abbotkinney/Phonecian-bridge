# Peer Exchange v1

## Scope

Peer Exchange v1 defines a transport-neutral binary envelope for authenticated
discovery advertisements and a deterministic receive/forward decision. It does
not open sockets or implement a radio, Wi-Fi, cellular, QUIC, or LoRa adapter.
The transport layer must send the returned packet bytes to the returned direct
neighbor identifiers.

## Packet format

All integers are little-endian.

| Field | Size |
|---|---:|
| Magic `PHNX` | 4 bytes |
| Version (`1`) | 1 byte |
| Hops remaining | 1 byte |
| Origin NodeKey | 16 bytes |
| Sequence | 8 bytes |
| Lease ticks | 4 bytes |
| Service count | 1 byte |
| Service entries | count × 3 bytes |
| Ed25519 public key | 32 bytes |
| Ed25519 signature | 64 bytes |

Each service entry is a 2-byte service ID followed by a 1-byte capacity class.
There are at most 32 services. Service IDs must be strictly increasing.
Trailing bytes, unknown versions, zero leases, invalid signatures, and packets
larger than the fixed maximum are rejected.

The Ed25519 signature covers the canonical domain-separated advertisement,
not the mutable hop counter. Relays can decrement the hop counter without
altering the origin's signature. The hop counter is a loop-containment limit,
not an authorization or trust mechanism.

## Receive and forwarding

1. Decode the exact bounded packet and verify its origin signature.
2. If hops remaining is zero, stop; do not admit or forward it.
3. Pass the advertisement to the durable authenticated receiver.
4. The receiver checks the per-origin persisted sequence and stages the cache.
5. Only after durable replay state commits does the advertisement become visible.
6. On acceptance, return the signed packet with hops decremented and the set of
   directly observed neighbors except the neighbor it arrived from.
7. A replay is classified as duplicate and is not forwarded.
8. A service advertisement never creates a direct-neighbor observation.

Forwarding preserves the original advertisement signature and public key.
Relays do not re-sign on behalf of an origin.

## Partition recovery

After a link returns, a peer can exchange its currently live signed
advertisements with its direct neighbors. Sequence high-water state prevents
old statements from being reaccepted even after leases expire. Expired live
entries must be refreshed by a newer origin sequence. This is a bounded
anti-entropy primitive, not a complete convergence protocol: no withdrawal
message, tombstone, multi-origin snapshot, or fairness scheduler is defined yet.

## Operational boundary

`PeerExchange::receive` returns forwarding targets and bytes; it does not send
them. A transport adapter must map a NodeKey to an authenticated live session,
apply per-peer byte/rate budgets, enforce timeouts, and report delivery status.
A direct neighbor is only a locally observed link and does not imply that the
remote peer is authorized for any advertised service.

## Tests

Unit tests cover canonical encode/decode, tamper and trailing-byte rejection,
hop decrement, forwarding only to other direct neighbors, replay suppression,
and zero-hop stopping.
