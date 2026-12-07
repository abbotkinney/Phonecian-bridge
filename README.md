# Phonecian Bridge

Phonecian Bridge is the human-facing coordination layer for the Phonecian machine-native network. It is designed to work across heterogeneous and intermittent transports while preserving explicit identity, capability, resource, provenance, and safety boundaries.

## Project boundary

This repository is independent. It does not import, modify, or merge with Venice Bridge.

## Current status

This is the specification and simulation foundation. The wire format is not frozen, no production cryptographic protocol is claimed, and no physical radio or actuator integration is implemented yet. See `docs/DECISIONS.md` and `docs/TESTBED.md` before treating any proposed behavior as production-ready.

## First demonstration target

A deterministic simulation with three digital nodes, one analog gateway, one constrained relay, and one archive node. The simulation will partition and reconnect links, preserve bounded messages, and report provenance and delivery state.

## Development

The initial Rust workspace and testbed are being established. Run `cargo test --workspace` when the Rust toolchain is available.

## Design principles

- Local operation must continue during partitions.
- No single server, transport, or node is mandatory.
- Resource limits are explicit and enforced locally.
- Gateway observations are not endpoint attestation.
- Observed, inferred, transmitted, and confirmed states remain distinct.
- Human-facing convenience must not silently expand machine capabilities.
