# Security, Identity, and Physical Safety Model

## Threat model
Assume links are observable, lossy, delayed, duplicated, reordered, and sometimes controlled by an adversary. Nodes may be compromised, misconfigured, resource-starved, or running stale software. Gateways may misdecode analog signals. Human operators may make mistakes. A valid cryptographic identity does not imply benign intent or correct behavior.

## Identity and attestation
Identity keys identify principals. Attestation is time-bounded evidence about a measured platform state under a verifier policy. Attestation levels communicate evidence strength, not reputation.
- L0: presence or gateway assertion only; suitable only for narrowly limited interactions.
- L1: key-based identity and software measurement evidence, subject to verifier policy.
- L2: hardware-rooted quote with freshness and measured components, only where supported.

These are design labels, not a finalized attestation standard. A gateway's own L1/L2 evidence never becomes endpoint attestation for a legacy radio or analog device.

## Capabilities
Capabilities are explicit, scoped, attenuable, expiring authorizations. A token binds issuer, subject, capability class, constraints, and validity. Delegation may only reduce authority. Revocation and offline behavior must be defined before deployment. Possession of a Bond ID, node identity, or attestation alone grants no application authority.

## Message integrity
The final protocol must specify a reviewed cryptographic construction. CRC is only error detection. MACs and signatures are not interchangeable. All security-sensitive metadata must be authenticated. Replay protection requires fresh nonces or sequence windows bound to session context.

## Physical actions
Default policy is observation before actuation. Commands require a narrowly scoped capability, target and operation allowlist, parameter and duration bounds, resource and duty-cycle limits, local safety interlocks, feedback policy, and auditable records of request, transmission, acknowledgement, and verified effect.

High-impact, irreversible, or hazardous actions require stronger authorization and may be prohibited by local policy. Loss of connectivity must not cause unsafe continuation. Define a safe local failure state for each actuator class.

## Spectrum and radio safety
Hardware capability and legal authorization vary by band and jurisdiction. Emergency and distress frequencies are not ordinary transmit channels. Initial spectrum module should be receive-only, capability-limited, duty-cycle bounded, and configured for actual receiver hardware and applicable rules.

## Secure development
Use established cryptographic libraries; do not invent primitives. Keep secrets out of logs and source control. Fuzz parsers, test malformed and replayed frames, audit dependencies, and obtain independent review before production use.
