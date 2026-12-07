# Discovery Anti-Entropy and Partition Recovery

## Purpose

This phase adds a bounded inventory comparison primitive for reconnecting
Phonecian peers after a network partition. It uses durable per-origin sequence
high-water marks and currently live signed advertisements.

## Inventory comparison

A peer exchanges a bounded list of (origin NodeKey, highest sequence) pairs.
For each origin:

- If local sequence is newer, the local peer may offer its live signed
  advertisement.
- If remote sequence is newer, the local peer may request that sequence.
- If the origin is unknown locally, request the remote sequence.
- If the sequence is equal, no action is required.
- If local high-water is newer but the live advertisement expired, report an
  offer at the inventory layer but do not fabricate or resend the expired
  payload. The origin must publish a newer signed sequence.

The current helper returns deterministic actions; a transport adapter is
responsible for exchanging inventory and satisfying requests.

## Lease semantics

A relay must not renew an origin's lease by replaying or re-wrapping the same
signed statement. Lease start is local receipt time. Expired live entries are
removed from the live signed inventory, while persistent sequence high-water
marks remain. A newer origin-signed sequence is required to refresh the entry.

## Partition recovery flow

1. Direct peers reconnect and establish an authenticated transport session.
2. They exchange bounded sequence inventories.
3. Each side computes offer/request/equal actions.
4. Requested live signed statements are transferred unchanged.
5. Receivers verify signatures, enforce persistent replay state, and use local
   receipt ticks to establish a new lease.
6. Accepted statements may be propagated with a decremented hop budget.
7. Expired, missing, or withdrawn origin state is not silently resurrected.

## Current limitations

This is anti-entropy planning, not a complete production convergence protocol.
There is no signed withdrawal/tombstone schema, no multi-page inventory cursor,
no inventory authentication/session framing, no transport, and no fairness or
bandwidth scheduler. Inventory actions do not authorize services or prove
reachability. A remote newer sequence may be requested, but only a valid
origin-signed statement can be accepted.

## Tests

Tests cover local-newer offers, remote-newer requests, equal-state no-op
semantics, live inventory, and lease expiry without resurrection.
