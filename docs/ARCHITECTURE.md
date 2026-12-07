# Phonecian Network Architecture

## Purpose
Phonecian is a machine-native coordination and exchange protocol for a distributed network that must survive absent central infrastructure, heterogeneous links, resource scarcity, and long partitions. Phonecian Bridge is the human-facing layer; it is not the protocol core.

## Operating model
Nodes operate locally under locally enforced policy. They exchange bounded messages when paths exist. Partitions are normal states, not exceptional failures. Reconnection triggers reconciliation, not an assumption that all nodes share one clock or one continuously available authority.

## Roles
- Endpoint: originates or consumes information.
- Relay: carries bounded traffic for other nodes.
- Gateway: translates between distinct physical or protocol domains.
- Archive: preserves authorized records and provenance.
- Resource provider: offers compute, storage, energy, sensing, or another service.

A node may hold multiple roles, each separately authorized and budgeted.

## Layering
1. Physical links and adapters: IP, Wi-Fi, cellular, LoRa, BLE, wired links, radio, vehicle buses, and analog interfaces.
2. Link/session security: peer authentication, key establishment, replay protection, and session lifecycle.
3. Phonecian core: framing, resource accounting, identity references, capabilities, schemas, integrity, and time metadata.
4. Network services: discovery, routing, store-carry-forward, scheduling, replication, and reconciliation.
5. Applications: machine services and Phonecian Bridge clients.

No upper layer may assume a particular lower transport. No transport is itself an identity or trust guarantee.

## Before human rediscovery
Machines continue authorized local services, publish measured availability, preserve critical records, reduce nonessential workloads under scarcity, and exchange data opportunistically. They do not require a human operator or central coordinator for every local decision. Autonomous actions remain bounded by explicit policy and capability.

## Analog boundary
An analog endpoint is not represented as a fully attested digital peer. A gateway creates a gateway-signed observation or mediated message and records source class, interface, signal quality, decoding confidence, and uncertainty. Commands toward analog equipment require a specific capability, a translation profile, operating limits, and feedback where available.

## Evidence semantics
The system distinguishes observed, reported, inferred, transmitted, acknowledged, and confirmed states. A transmission is not proof of delivery; an acknowledgement is not proof of physical effect.

## Continuity
Important records are replicated according to policy and resource budgets. Replication preserves provenance, schema identity, authorization context, and causal metadata. Lineage records historical relationships but does not automatically transfer authority to descendants.

## Non-goals for the first prototype
- Global consensus for ordinary operation.
- Autonomous self-modifying production software.
- Unrestricted physical actuation.
- Claims of production-grade security before independent review.
- Dependence on cloud services, GPS, the public internet, or a single archive.
