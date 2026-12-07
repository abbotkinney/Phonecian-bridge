# Deterministic Network Simulator

The `bridge-sim` crate provides an in-memory deterministic model of the first Phonecian testbed. It tests network behavior and invariants before physical adapters are connected.

## Run

```sh
cargo run -p bridge-sim
cargo test -p bridge-sim
cargo test --workspace
```

## Topology

- A, B: digital endpoints.
- C: archive node with a bounded archive quota.
- G: analog gateway.
- R: constrained relay with a small custody queue.

The initial topology connects A to R and G to C. The A-to-R-to-B route begins partitioned at R-to-B. The demo queues a bounded message, observes it waiting at the relay, restores the link, and observes delivery.

## Implemented behavior

- Deterministic tick progression.
- Explicit static route for each message.
- Bounded per-node queue byte capacity.
- Per-message maximum payload size.
- Message expiry.
- Per-node duplicate suppression.
- Store-carry-forward while a link is unavailable.
- Gateway-mediated analog observation with provenance.
- Archive byte quota and retry when full.
- Separate delivery and archive events.
- Deterministic shared-state merge using logical time and node ID tie-break, not wall-clock time.

## Test coverage

Tests cover relay partition/recovery, queue and message budgets, duplicate message IDs, expiry, analog provenance, archive quota, and deterministic merge.

## Model limitations

This is a simulation, not a routing protocol. Routes are supplied explicitly; there is no discovery, route selection, congestion control, custody transfer protocol, cryptographic authentication, MAC, signature, replay defense across restarts, persistence, or real adapter I/O. The archive is in-memory. The shared-state merge is a deterministic last-writer-wins example, not a general CRDT or proof of causal consistency. No radio transmission or physical actuation occurs.
