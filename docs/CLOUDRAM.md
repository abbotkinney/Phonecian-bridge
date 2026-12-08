# CloudRAM — cloud resource discovery map

**Status:** runtime module, seed registry, startup hook, and simulator startup integration are present; no continuously running production worker or provider-specific API adapter is deployed.  
**Purpose:** maintain a current map of usable compute, hosting, edge, and peer-network resources. CloudRAM is a discovery/evidence layer, not a scheduler or grant authority.

## Product rule

Every application start runs a bounded CloudRAM refresh before the map is presented as current:

1. Load the last persisted registry and observations.
2. Run provider-independent discovery and configured provider/protocol probes.
3. Recheck every saved candidate with a safe, read-only availability probe.
4. Add newly discovered candidates as candidate/unverified.
5. Mark a point available only after a successful, attributable check.
6. If a point fails its required check, remove it from the active map immediately and record a timestamped failure/tombstone in history. Do not erase the audit record.
7. If a later startup finds it healthy, restore it with a new observation.
8. Persist atomically; publish map generation, checked-at time, and per-point evidence.

A timeout means failed availability for this map generation, not proof of permanent provider shutdown. Distinguish unreachable, unavailable, expired, requires_signup, requires_payment, and unknown. Never present unknown as live.

## Point schema

Each point has a stable id; name; kind (vps, sandbox, ci_runner, edge, p2p_compute, relay, storage, overlay, onion_service); provider; jurisdiction; region; languages; protocols; signup/docs URLs; billing classification; published resource limits; use cases; constraints; safe probe definition; status; active flag; last_checked_at; last_success_at; evidence URL and note.

Never store credentials, bearer tokens, private keys, cookies, payment data, or private endpoint URLs in this registry. Secrets belong in protected runtime configuration.

## Required international discovery rule

For each discovery cycle, select **five distinct foreign countries at random** from the maintained country pool, excluding the operator's home country (default US, configurable). Selection is uniform over eligible countries, without replacement within a cycle. Persist the selected countries and selection timestamp for auditability.

For every selected country:
- Search hosting, VPS, developer sandbox, edge runtime, community network, relay, storage, and decentralized compute.
- Search in local languages as well as English. Translate the intent, not merely the country name.
- Include providers whose primary site, documentation, signup, or support is not in English.
- Record language and jurisdiction; never infer physical server location from marketing language.
- Prefer independent/local providers and open protocols; avoid US-only search bias.
- Search results are candidates only. Verify current terms, no-card requirement, region, limits, and health separately.
- Never skip a country because its language is unfamiliar; use a language lookup and translation.

### Country pool (starter set)

This is a sampling pool, not a claim that each country has a qualifying host.

| Country | Search languages |
|---|---|
| Germany | German, English |
| France | French, English |
| Netherlands | Dutch, English |
| Poland | Polish, English |
| Romania | Romanian, English |
| Czechia | Czech, English |
| Spain | Spanish, English |
| Portugal | Portuguese, English |
| Italy | Italian, English |
| Sweden | Swedish, English |
| Finland | Finnish, English |
| Estonia | Estonian, English |
| Switzerland | German, French, Italian, English |
| Türkiye | Turkish, English |
| Japan | Japanese, English |
| South Korea | Korean, English |
| Taiwan | Traditional Chinese, English |
| Singapore | English, Mandarin |
| Malaysia | Malay, English |
| Indonesia | Indonesian, English |
| Thailand | Thai, English |
| Vietnam | Vietnamese, English |
| India | Hindi, English |
| Philippines | Filipino, English |
| Brazil | Portuguese, English |
| Mexico | Spanish, English |
| Argentina | Spanish, English |
| Chile | Spanish, English |
| South Africa | English, Afrikaans |
| Kenya | Swahili, English |
| Nigeria | English |
| Morocco | Arabic, French |
| Egypt | Arabic, English |
| UAE | Arabic, English |

Use a cryptographically secure random source when available. A securely generated, persisted seed is acceptable for deterministic replay. Do not use a fixed rotation or always choose the same countries.

## Query construction

For each country/language pair, create equivalent query families, e.g.:
- English: “free VPS no credit card [country]”, “developer sandbox free tier [country]”, “independent hosting provider [country]”, “libp2p relay operator [country]”.
- Local-language equivalents of the same intent.
- Terms for no-card/no-billing-verification, free trial, student/community hosting, open source, peer-to-peer, and local data centre.

Keep the original query, translated query, language, timestamp, and result URL in the discovery audit. A provider's marketing claim is not verified account eligibility. Automated discovery must not create accounts.

## Refresh and failure policy

- Run on every app start; use a short startup budget and continue asynchronously if discovery is slow.
- Also support manual refresh and periodic refresh while the app remains open.
- Use per-point timeouts, bounded concurrency, retry backoff, and a global request budget.
- A failed probe hides the point from the active view for this generation. Retain it in history with failure reason and retry time.
- A second independent safe check may distinguish local DNS/network failure from provider outage. The point remains hidden until positive evidence returns.
- Respect robots.txt, published APIs, rate limits, provider terms, and network safety. No port scanning, credential guessing, account creation, or intrusive probing.
- A peer relay is available only if its documented reservation/health check succeeds. Protocol existence alone is not availability.
- CI runners are ephemeral execution opportunities, not always-on servers. Public gateways are not compute hosts.

## Map layers

1. **Compute:** VPS, sandbox, CI runner, edge, decentralized compute.
2. **Transport:** libp2p relay, Yggdrasil, Tor onion service, Nostr relay.
3. **Storage/content:** IPFS and compatible pinning/storage services.

Do not count transport or storage protocols as compute capacity. Show country/region, provider, resource limits, expiry, signup/billing caveats, evidence link, check method, and last-checked time.

## Integration boundaries

- CloudRAM discovers and reports; Oscar remains the canonical resource policy/supervisor and decides whether a resource may be used.
- CloudRAM must not issue worker grants, leases, or resource budgets.
- Phonecian Bridge owns network transport and telemetry contracts.
- Discovery results are untrusted external data. Validate and normalize before persistence.
- First implementation is read-only: no provider account creation, deployments, billing actions, or remote commands.
- Available does not mean authorized to execute. Oscar separately validates policy, capabilities, quotas, and execution receipts.

## Implementation sequence

1. Registry schema and seed points.
2. Pure country sampler and localized query builder with deterministic tests.
3. Bounded read-only probes and result normalization.
4. Atomic registry persistence and active/history projections.
5. Wire startup refresh into app entry point; expose generation and telemetry.
6. Add adapters only where official, permitted APIs exist.
7. Test: five unique foreign countries; home-country exclusion; language coverage; successful point added; failed point hidden; failure retained in history; recovered point restored; secrets never serialized; offline startup uses stale last-known map.

## Acceptance criteria

- Every app start triggers refresh without blocking indefinitely.
- Exactly five unique eligible foreign countries per completed cycle; if fewer than five are configured, report a configuration error.
- Each selected country has a local-language query when a non-English language is listed.
- Only currently passing probes appear in the active map.
- Failed points disappear from active view but remain auditable.
- Offline startup shows last-known points as stale/unknown, never falsely green.
- No provider credentials or billing details enter source control.
- Unit/integration tests cover the lifecycle above.
