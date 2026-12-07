# Time and Evidence Semantics

## Time is not one thing
1. Local monotonic time: elapsed-time measurement within a boot/session domain; not directly comparable across nodes.
2. Logical/causal time: Lamport or hybrid logical metadata used to order causally related events.
3. Estimated network time: an estimate with explicit uncertainty and source.
4. External reference time: GPS, radio, or other reference with declared quality and uncertainty.

Logical time is not a synchronized wall clock. Do not encode it as a clock-quality class.

## Event envelope (conceptual)
A future event schema should carry an origin identifier, origin boot/session epoch, monotonic counter or elapsed value, logical clock component, optional external-time estimate, uncertainty, and source-quality metadata. Exact binary widths and rollover behavior remain OPEN.

## Evidence provenance
Every observation should identify the reporting principal and method, schema/version, acquisition time context, uncertainty/confidence, and whether it was directly measured, received, or inferred. Derived results should retain references to their inputs where feasible.

## Delivery and physical-effect states
- queued: stored locally for possible later forwarding;
- transmitted: handed to a transport;
- link-acknowledged: transport/link acknowledgement received;
- application-acknowledged: destination application confirmed receipt;
- effect-reported: target reports a state change;
- effect-verified: independent measurement confirms the intended effect.

These states must not be collapsed into a generic delivered flag.

## Partition reconciliation
Use causal metadata and deterministic application-specific merge rules. Wall-clock timestamps alone must not resolve conflicts. Every merge must preserve origin and provenance. Conflict resolution policies must be explicit for each shared data type.
