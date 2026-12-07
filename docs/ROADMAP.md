# Implementation Roadmap

## Phase 0 — specification foundation
Establish architecture, security boundaries, resource model, time/evidence semantics, gateway contract, decisions, and testbed criteria. Mark unresolved wire-format details explicitly.

## Phase 1 — deterministic protocol primitives
Implement bounded frame parsing only after the wire format is resolved. Add resource-vector pack/unpack reference vectors, schema identifiers, event provenance, and deterministic time/evidence types. Fuzz malformed input.

## Phase 2 — simulated network services
Implement node identities for simulation, local queues, routing over a fixed topology, store-carry-forward, duplicate suppression, expiry, resource admission, and reconnection reconciliation.

## Phase 3 — gateway simulation
Implement analog observation profiles, gateway provenance, confidence and uncertainty, and a simulated outbound command path with capability checks and explicit non-confirmation semantics.

## Phase 4 — two operator clients
Build Android and iOS clients over a documented Bridge API. Begin with text, presence, shared checklist, delivery state, and link uncertainty. Human identity enrollment and capabilities are explicit.

## Phase 5 — real adapters
Add IP/Wi-Fi first, then BLE and a hardware-specific LoRa adapter. Test interoperability and resource behavior on actual hardware. Radio operation requires appropriate hardware and legal configuration.

## Phase 6 — controlled physical interfaces
Introduce read-only machine status before actuator commands. Each actuator class requires its own threat model, capability policy, safety envelope, interlocks, and field validation.

## Release gates
No protocol freeze without exact wire specification, test vectors, fuzzing, interoperability coverage, security review, and migration/version rules. No physical actuation without separate safety review. No claim of production readiness based only on simulator tests.
