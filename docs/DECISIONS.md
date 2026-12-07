# Decisions and Open Questions

This file separates provisional engineering choices from unresolved protocol design. Nothing marked OPEN is silently assumed to be standardized.

## Provisional decisions
1. Layer separation: Phonecian core, network services, adapters, and Phonecian Bridge applications are distinct modules.
2. Partition-first behavior: nodes continue local authorized work during partitions; queues are bounded.
3. Gateway honesty: gateway attestation proves gateway identity and processing, not analog endpoint identity.
4. Evidence states: observed, reported, inferred, transmitted, acknowledged, and confirmed are distinct.
5. No implicit authority inheritance: lineage and Bonds do not grant capabilities automatically.
6. Resource accounting: operations declare byte, compute, storage, energy, lifetime, and/or link constraints as applicable.
7. Physical commands require narrowly scoped capabilities, limits, and feedback semantics.

## OPEN: wire format
- Full header describes a 4-byte Resource Budget, while the proposed ResourceVector struct is 8 bytes.
- Constrained 16-bit ResourceVector reserves bit 0 for an extension, but the extension encoding and versioning are not defined.
- Full and constrained headers need exact lengths, endian rules, canonical encodings, maximum sizes, and malformed-frame behavior.
- Sequence/nonce fields need a complete replay and wraparound strategy.

No production parser should be written against guessed offsets or implicit extension rules.

## OPEN: integrity and cryptography
- CRC detects accidental corruption; it is not authentication.
- A MAC authenticates data under a shared secret; a digital signature provides a different trust and verification model.
- Poly1305 must be used only with a correctly derived, one-time key and a specified construction.
- Define authenticated fields, key establishment, key rotation, replay windows, downgrade resistance, and algorithm agility.
- Select vetted libraries and obtain independent cryptographic review before production use.

## OPEN: time
Logical ordering is not a clock-quality class. Encode causal/logical metadata separately from local monotonic time and estimated external time. Every estimated time must carry uncertainty and source quality. Define rollover and reboot behavior.

## OPEN: attestation
Define precise L0/L1/L2 evidence, challenge freshness, verifier policy, measurement format, revocation, and downgrade handling. A gateway can attest to its own hardware/software and to what it observed; it cannot elevate an analog endpoint to L2.

## OPEN: capabilities and Bonds
Define canonical token encoding, issuer/subject binding, expiry semantics, attenuation rules, delegation depth, revocation distribution, and offline verification. Bonds do not grant authority without explicit capabilities.

## OPEN: anti-starvation
The suggested 15–25% reservation is a tunable policy, not a universal protocol constant. Define local measurement windows, eligibility, fairness queues, emergency overrides, and abuse handling. A peer's claim must not force another node to reserve resources without local policy approval.

## OPEN: routing and reconciliation
Define route discovery, duplicate suppression, message IDs, custody transfer, expiry, hop limits, storage accounting, acknowledgement meaning, CRDT selection, conflict resolution, and provenance retention.

## OPEN: analog and physical control
Define interface-specific schemas, signal confidence, calibration provenance, legal transmission constraints, command allowlists, safety envelopes, fail-safe behavior, and confirmation semantics. Receive-only operation should be the default for emergency spectrum monitoring.

## Freeze criteria
A protocol version is not frozen until its binary layout, reference vectors, error behavior, security analysis, interoperability tests, and version negotiation rules are reviewed and implemented.
