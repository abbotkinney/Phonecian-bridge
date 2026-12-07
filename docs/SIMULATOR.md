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

The topology includes A-to-R-to-B and an alternate A-to-G-to-C-to-B path. The original demo queues a bounded message, observes it waiting at the relay, restores the link, and observes delivery. Route discovery uses deterministic breadth-first search over currently available links. Nodes can inspect directly connected neighbors separately from services advertised by currently reachable providers. A forwarding node repairs a stale route locally when its next hop disappears, avoiding already visited intermediaries and recording a route-repair event; if no alternate path exists, it retains the message in its bounded queue.

## Implemented behavior

- Deterministic tick progression.
- Deterministic shortest-path discovery over live links (BFS with stable NodeId tie-breaking).
- Discovered-route injection and explicit `NoRoute` results when all paths are cut.
- Node-local direct-neighbor discovery, separate from reachable service discovery.
- Per-hop route repair after a next-hop failure, with loop-avoidance against prior forwarding provenance and explicit repair/wait events.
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

This is a simulation, not a routing protocol. Discovery remains a centralized in-memory model over the simulator's shared link table; the neighbor/service APIs and hop-local repair exercise the intended node-local behavior but do not implement a distributed wire protocol, gossip convergence, authenticated advertisements, or real adapter I/O. There is no congestion control, formal custody-transfer protocol, cryptographic authentication, MAC, signature, replay defense across restarts, persistence, or real adapter I/O. The archive is in-memory. The shared-state merge is a deterministic last-writer-wins example, not a general CRDT or proof of causal consistency. No radio transmission or physical actuation occurs.
