# Signed inventory page protocol

Phonecian peers need a bounded way to compare discovery high-water marks after
a partition. This module defines a canonical signed inventory page.

## Wire layout (version 1)

| Field | Size |
|---|---:|
| Magic `PHNI` | 4 bytes |
| Version | 1 byte |
| Page index | 4 bytes, little-endian |
| Has-more flag | 1 byte (0 or 1) |
| Entry count | 2 bytes, little-endian |
| Entries | count × 24 bytes |
| Ed25519 public key | 32 bytes |
| Ed25519 signature | 64 bytes |

Each entry is a 16-byte origin NodeKey followed by an 8-byte little-endian
highest sequence. Entries must be strictly increasing by origin. A page holds
at most 64 entries. The signature covers a domain separator, public key,
sender identity, page index, continuation flag, count, and every entry.

## Security boundaries

- The sender signature authenticates the inventory page, not the truth or
  availability of every origin listed in it.
- The page does not replace the origin signature on an advertisement.
- Requested advertisement payloads must be verified by the existing signed
  advertisement decoder and admitted through durable replay protection.
- Page index and has-more support pagination, but the caller must bind pages to
  one authenticated session, enforce contiguous indexes, set total byte/page
  budgets, and reject conflicting snapshots.
- This is a protocol primitive, not a socket, QUIC, TCP, or radio implementation.

## Next integration work

Add a session state machine for page sequencing and snapshot bounds, then
connect inventory comparison to bounded request/response scheduling over an
authenticated transport. Do not trust remote page contents as authorization.
