# Resource Model

## Resource dimensions
A resource offer or budget may describe maximum bytes, compute time, storage duration, energy class, priority class, relay requirement, store-forward permission, and message lifetime. A node must distinguish physical capacity from locally allocatable capacity: spare compute may be reserved for critical services.

## Compact 16-bit proposal (provisional)
| Bits | Meaning | Proposed values |
|---|---|---|
| 15–14 | Energy class | tiny, low, medium, high |
| 13–12 | Priority class | normal, background, anti-starvation request, reserved |
| 11–9 | Maximum bytes class | 16, 32, 64, 128, 256, 512, 1024, extended |
| 8–6 | Maximum hold class | 0s, 1s, 5s, 30s, 5m, 30m, 3h, 24h |
| 5–3 | Compute class | none, minimal, low, medium, high, reserved, reserved, reserved |
| 2 | Relay required | boolean |
| 1 | Store-forward allowed | boolean |
| 0 | Extension follows | boolean |

This field is a compact class advertisement, not a precise energy or compute measurement. Exact units, extension format, and compatibility rules remain OPEN. Reserved values must be rejected or safely ignored according to a future versioned rule.

## Full ResourceVector proposal
The supplied proposal is eight bytes: u16 max_bytes, u16 max_ms_cpu, u8 max_storage_sec, u8 energy_class, u8 priority_class, u8 reserved. It does not fit the 4-byte Full Header budget slot as written. Do not truncate it or silently reinterpret it. The full-header field must be revised before wire-format freeze.

## Admission and scheduling
Admission is local. A node accepts work only if required resources fit its allocatable budget and policy. Queues are bounded by bytes, item count, age, and per-source share. Expired work is discarded with a defined status. Critical traffic may preempt only under explicit policy.

## Anti-starvation
An anti-starvation flag is a request/eligibility signal, not a command to reserve resources. Each node locally evaluates evidence of constrained connectivity, applies fair queuing and aging, and may reserve a configurable share for qualifying traffic. The suggested 15–25% range is a test parameter, not a universal constant. Normal traffic may borrow idle capacity if it can be reclaimed safely.

## Degradation
Under resource pressure, nodes reduce optional work, advertise degraded service, preserve critical records, and reject new work before violating limits. They must not promise delivery when only local queueing occurred.
