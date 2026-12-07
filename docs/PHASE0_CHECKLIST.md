# Phase 0 Acceptance Checklist

- [x] Establish independent repository boundary.
- [x] Document network architecture and node roles.
- [x] Record unresolved wire-format and cryptographic decisions.
- [x] Define identity, capability, gateway, and physical safety boundaries.
- [x] Define resource, time, and evidence semantics.
- [x] Specify a deterministic partition/reconnection testbed.
- [x] Add Rust workspace and minimal typed core vocabulary.
- [x] Add continuous integration checks for formatting and workspace tests.
- [ ] Resolve the open protocol decisions before implementing wire parsing or cryptographic framing.
- [ ] Implement the deterministic simulator and satisfy the testbed pass criteria.

The first eight items are repository artifacts, not proof that the protocol or simulator is production-ready.
