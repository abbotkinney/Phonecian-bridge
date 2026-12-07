# First Demonstration Testbed

## Goal
Demonstrate the architecture in a deterministic simulator before connecting real radios, phones, vehicles, or actuators.

## Topology
- Digital node A: originates a status record and a bounded task.
- Digital node B: consumes records and participates in shared-state reconciliation.
- Digital node C: provides archive storage under an explicit quota.
- Analog gateway G: receives a simulated legacy measurement and labels it gateway-mediated.
- Constrained relay R: low bandwidth, bounded buffer, intermittent availability.

## Required scenarios
1. Normal exchange: A and B exchange a message with explicit provenance and resource accounting.
2. Partition: links between regions are disabled; local authorized work continues.
3. Store-carry-forward: a bounded message waits at R and is forwarded after a route returns, subject to expiry and capacity.
4. Duplicate and reorder: repeated and reordered messages do not corrupt application state; duplicate handling is deterministic.
5. Resource exhaustion: queues reject or evict according to policy without exceeding configured limits.
6. Analog observation: G converts a simulated legacy reading into a gateway-mediated observation; endpoint attestation is not fabricated.
7. Evidence semantics: queued, transmitted, acknowledged, and confirmed are distinguishable.
8. Archive continuity: C preserves authorized records with origin and provenance; deletion or expiry policies are exercised.
9. Clock disagreement: logical ordering remains valid when node wall clocks disagree or jump.
10. Reconnection merge: shared state converges according to explicit merge rules without relying on wall-clock order.

## Pass criteria
- No unbounded queues.
- No message exceeds configured byte/lifetime limits.
- No analog endpoint is represented as digitally attested by the gateway.
- No transmission is reported as confirmed delivery.
- No resource budget is exceeded in deterministic tests.
- Partitions do not stop unrelated local operations.
- Reconnection produces deterministic, provenance-preserving state.

## Out of scope
Real RF transmission, emergency frequency scanning, physical actuation, production cryptography, and claims of field reliability. Those require separate hardware, legal, security, and safety reviews.
