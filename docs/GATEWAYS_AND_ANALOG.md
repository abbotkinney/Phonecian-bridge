# Gateways and Analog Interoperability

## Gateway role
A gateway connects domains that do not share the same protocol or trust properties. It is a translator and security boundary, not a magic identity bridge.

## Inbound path
1. Receive signal or physical input.
2. Record interface, band/medium, timestamp context, signal quality, and calibration context where available.
3. Decode using a versioned, allowlisted profile.
4. Validate format and integrity appropriate to that medium.
5. Classify source as analog, legacy, unknown, or independently authenticated.
6. Create a gateway-signed observation that preserves the distinction between source and gateway.
7. Apply resource limits and forward or store bounded data.

## Outbound path
1. Authenticate the requesting principal and verify a narrowly scoped capability.
2. Check target/interface allowlist and supported command schema.
3. Validate parameter bounds, duty cycle, energy, and local safety interlocks.
4. Translate to the native protocol.
5. Transmit only when permitted by device configuration and applicable law.
6. Report the strongest available outcome: transmitted, acknowledged, effect-reported, or effect-verified.

## Adapter contract
Each adapter exposes discovery, send, receive, link status, measured capacity, uncertainty, and supported features. It states maximum frame size, queue capacity, reliability, latency range, duty-cycle limits, and whether delivery acknowledgements are available. Adapter code must not fabricate missing measurements.

## Analog Presence
Analog Presence is a gateway-originated representation of detected presence or signal activity. It is not a claim that the analog source has a Phonecian identity, key, capability token, or attestation.

## Spectrum discovery
Initial implementation should be receive-only. Scan only frequencies supported by hardware and permitted configuration. Emergency/distress bands have special constraints; do not transmit on them. Phone hardware generally cannot scan arbitrary RF spectrum without external receiver hardware.
