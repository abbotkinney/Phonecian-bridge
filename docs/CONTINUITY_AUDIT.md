# Binary Table and Architecture Continuity Audit

**Audit date:** 2026-12-08  
**Scope:** `abbotkinney/oscar-resolve` binary table/resolver; `abbotkinney/Phonecian-bridge` architecture, Rust core, telemetry, and Supervisor branches.  
**Change policy:** This audit is documentation only. It does not replace formats, migrate data, deploy services, or change runtime code.

## Executive result

The existing foundations are worth preserving. The Oscar table fixture passes its outer binary integrity check. Phonecian already has separate discovery, inventory, replay, and resource modules, plus a canonical lease/energy Supervisor. The fractures occur at the boundaries between those pieces: schema metadata is not bound tightly enough to binary data; resource wire encoding is unresolved; the newer telemetry/Supervisor work introduces parallel backend and policy paths; and policy records are not yet host-level enforcement.

**Continuity rule:** keep the existing tree and data flow. Add adapters, manifests, migrations, and conformance tests beside the existing implementation. Do not replace the OSCTABLE format, duplicate the canonical Supervisor, or create a second telemetry contract.

## 1. Binary table audit — Oscar Resolve

Relevant files:
- `oscar-resolve/oscar_table.py`
- `oscar-resolve/oscar_resolve.py`
- `oscar-resolve/tables/toasters@3.schema.json`
- `oscar-resolve/tables/toasters@3#659346f3d977df53bcca72dec3814ec1e1efb91de1584eace08d707fba8128ce.tbl`
- `oscar-resolve/test_resolve.py`

### Verified fixture

The checked-in toaster fixture is 244 bytes: a 52-byte OSCTABLE header followed by 12 rows × 16 bytes. Header magic is `OSCTABLE`, binary container format version is 1, flags are zero, row count is 12, and row width is 16. Recomputing SHA-256 over the specified prefix plus body produces:

`659346f3d977df53bcca72dec3814ec1e1efb91de1584eace08d707fba8128ce`

That matches both the header digest and filename digest. The sample rows decode consistently as little-endian `<HHIQ` (u16 id, u16 temperature, u32 uptime, u64 serial). **Fixture integrity: PASS.** This verifies the checked-in bytes, not authenticity of whoever supplied them.

### Fracture register

| ID | Where it breaks | When it happens | Risk | Additive solution |
|---|---|---|---|---|
| B1 | `Table.__init__` and `Resolver.add_table()` | A caller constructs a `Table` directly and registers it without calling `parse()` | The constructor checks dimensions and digest length, but does not recompute the digest. The resolver then trusts the registered digest key. This bypasses the verified-parse path. | Recompute and compare the digest inside `add_table()` (or make verified construction the only supported factory). Add a regression test for a deliberately incorrect digest. Keep the current file format. |
| B2 | `*.schema.json` sidecar | After the binary blob is verified and the sidecar is loaded | The SHA-256 covers the binary header prefix and body, not the sidecar. The sidecar can be changed independently while the binary digest remains valid. | Add a versioned manifest that includes the schema digest, or sign a manifest containing both binary and schema digests. Preserve legacy sidecars as a local-only compatibility path. |
| B3 | `load_tables()` schema loading | When a table is registered | Validation only checks that `columns` is a list. It does not check column count, types, offsets, widths, endian rules, or whether fields exactly fill the 16-byte row. The fixture sidecar says `temp_c` and `uptime_s`; test-created metadata uses `temp` and `up`. | Extend the sidecar additively with typed field descriptors (offset, width, signedness/encoding, name, unit). Validate the descriptors against row width. Keep `columns` as a legacy display projection. Align test and fixture names. |
| B4 | Filename reference `toasters@3#…` versus header version 1 | During `load_tables()` and resolver registration | The filename's `@3` is used as the resolver table version; the header's `version=1` is stored on `Table.version`. These may intentionally mean schema version 3 and container-format version 1, but the names do not distinguish them and no explicit check documents the relationship. | Name them separately: `format_version=1` in the binary header and `schema_version=3` in the manifest/reference. Reject unsupported format versions and mismatched manifest/schema versions. Do not rename or rewrite existing references until a compatibility alias exists. |
| B5 | `Resolver.handle()`, `_gate()`, `_table()`, `_obj()` | When a model asks to resolve a reference | The advertised `caps` are returned by `self` but are not checked before handlers run. `cpu_ms`, `wall_ms`, and `retries` are checked against a grant ceiling but are not measured or enforced by the table/object handlers. Byte size is enforced for table/object reads. | Add a per-reference capability check before dispatch. Treat unmeasured budgets as declared limits, not enforced limits; add host-side accounting where work can consume resources. Add tests proving an empty capability set cannot read tables. |
| B6 | `phonecian_oscar.scan_reply()` | When a model returns multiple protocol lines | Prose is printed first, then every protocol line is executed; a later refusal does not undo earlier successful resolutions. Current operations are read-oriented, so immediate impact is limited, but this is unsafe as a future multi-action transaction model. | Keep v1 read-only. Before adding mutations, add preflight/atomic batch semantics or one action per turn, with explicit partial-result reporting. |

### Binary table continuity decision

Keep **OSCTABLE v1** as Oscar Resolve's fixed-width data-table container. Do not fold it into Phonecian's discovery or inventory packet formats. Add a manifest/validation layer around it. The table digest proves byte integrity; it does not prove publisher identity or permission to use the table. Remote distribution therefore needs a separately authenticated manifest or trusted channel.

## 2. Phonecian architecture and protocol audit

Relevant existing files:
- `docs/ARCHITECTURE.md`
- `docs/RESOURCE_MODEL.md`
- `docs/DECISIONS.md`
- `crates/phonecian-core/src/resource.rs`
- `crates/phonecian-core/src/peer_exchange.rs`
- `crates/phonecian-core/src/inventory_protocol.rs`
- `crates/phonecian-core/src/inventory_session.rs`
- `crates/phonecian-core/src/replay_store.rs`
- `ops/network-status/collector/`
- `ops/supervisor/`

### Existing flow to preserve

1. **Physical/link adapters** — IP and other transport adapters carry bounded packets; a transport is not an identity.
2. **Authenticated protocol core** — discovery advertisements and inventory pages are encoded, verified, and admitted separately from transport I/O.
3. **Durable state and reconciliation** — replay high-water marks persist locally; anti-entropy compares bounded inventories after partitions.
4. **Network services and resource governance** — discovery, exchange, telemetry, and the Supervisor manage distinct responsibilities.
5. **Applications** — Oscar and Bridge clients consume the services without becoming the protocol authority.

Existing binary formats are distinct and should remain distinct: `PHNX` discovery packets, `PHNI` signed inventory pages, `PHNRPL01` local replay snapshots, and `OSCTABLE` Oscar data tables. Each needs its own version and test vectors; do not infer that one format's version or digest applies to another.

### Architecture fracture register

| ID | Where it breaks | When it happens | Risk | Additive solution |
|---|---|---|---|---|
| A1 | `docs/RESOURCE_MODEL.md` versus `resource.rs` | When a resource budget is moved from the model into a wire header | The document's Full ResourceVector is 8 bytes, while it says the full-header budget slot is 4 bytes. The Rust model has u16 bytes, u16 CPU ms, u8 storage seconds, energy and priority enums, plus two booleans (nine logical field bytes before any compiler layout); it has no defined encoder/decoder and no reserved-byte rule. | Keep the format OPEN. Decide whether the 4-byte header carries a compact class code and the 8-byte vector is an extension. Define exact lengths, endian, reserved values, extension/version rules, and golden vectors before implementing a codec. Do not truncate or reinterpret. |
| A2 | `inventory_protocol.rs` and `inventory_session.rs` | When a signed inventory page is accepted in a new exchange | Pages are signed and a receiver enforces sender consistency, contiguous page indexes, ordering, and bounds. However, a valid old page can be replayed in a later session: there is no challenge nonce or snapshot/session identifier in the signed page. | Add a session challenge or snapshot ID to the signed bytes and bind the receiver to the authenticated transport session. Preserve v1 decode for old peers; negotiate v2 explicitly. |
| A3 | `docs/ARCHITECTURE.md` versus implemented modules | When a reader tries to map the five architecture layers to code ownership | The document describes the right layering but does not map each layer to concrete modules/services. The Rust crate contains several protocol primitives, but no single generic packet envelope or resource codec is present. | Add a module ownership map and a protocol registry documenting magic, version, bounds, signature/checksum, and owner for PHNX, PHNI, PHNRPL01, and OSCTABLE. Treat the absence of a generic envelope as an explicit design choice until one is justified. |
| A4 | `ops/supervisor/` versus PR #18's `supervisor_policy` / `worker_grants` | When the stacked Cloudflare telemetry/Supervisor work is merged or deployed | The existing Supervisor already has workers, projects, resources, exact-scope grants, expiring leases, an energy ledger, and audit records. PR #18 adds a second policy/grant model with worker/CPU/memory/daily-runtime caps, but no lease or energy-ledger flow. Two authorities would have different defaults and accounting. | Keep `ops/supervisor/` canonical. Port useful PR #18 caps into it with additive migrations and triggers. Bind enrolled telemetry nodes to existing Supervisor workers with a mapping table or explicit node ID field. Extend the existing scope allowlist for read/report capabilities. Do not create or retain a second authoritative `worker_grants` system. |
| A5 | `ops/network-status/collector/` versus PR #16's `ops/network-status/cloudflare/` | When choosing a telemetry host/backend | The existing Go collector stores local JSON and already defines the heartbeat/dashboard contract. PR #16 adds a D1-backed Worker with matching endpoint names and changes the dashboard to accept a Worker URL. The PR README describes it as a replacement, but there is no backend conformance suite proving both implementations behave identically. | Treat Cloudflare as an additional backend adapter for the same API contract, not a new telemetry protocol. Add shared contract tests for enrollment, heartbeat, auth, stale/unknown status, snapshots, and revocation. Keep Go as the local/offline reference backend. |
| A6 | Supervisor policy/leases versus actual resource execution | When a worker receives a grant or lease | The canonical Supervisor documentation correctly says grants and leases govern cooperating workers; they do not by themselves enforce OS CPU/memory limits or provide database/cloud credentials. The current telemetry heartbeat also does not prove resource consumption. | Keep execution disabled until lease-checking resource adapters and host-level enforcement exist. Add cgroup/container limits where supported, adapter-side lease validation, usage receipts, and independent telemetry. Never label a policy grant as a running worker or a measured energy saving. |
| A7 | `docs/NETWORK_TELEMETRY.md` and `inventory.json` | Between code merge, deployment, enrollment, and first heartbeat | The inventory snapshot records the Go collector/agent as code-only and not deployed/enrolled; Oracle and Oscar runtime are unknown. A merged commit or successful static deploy is not a machine heartbeat. | Preserve the current evidence states: code-only, deployed, enrolled, fresh heartbeat, and acknowledged end-to-end route. Only promote status after the corresponding evidence exists. |

## 3. Branch and verification timing

- Oscar fixture: binary header/dimensions/digest manually verified on 2026-12-08.
- Phonecian PR #16, head `f24e8a8890fb6f5f119c673a3059f86bc50b164b`: Rust CI, Cloudflare Worker CI, and Go telemetry CI all reported success. The branch is 33 commits ahead and 2 commits behind current `main`; GitHub currently reports it as not mergeable. Update/reconcile it with current `main` before merge.
- Phonecian PR #18, head `01a0a529a73e6b8347e67e9024683922d99be080`: Rust and Go checks passed, but its Cloudflare Worker check failed. It is stacked on the older PR #16 head `47c33523e5916f2f8d3f25595c256aa83631389d`, not the corrected PR #16 head. Rebase/update it only after PR #16 is reconciled and merged, then rerun all checks.
- No Cloudflare resource, D1 database, live collector, enrolled machine, or running Oscar daemon was verified by this audit.

## 4. Repair order — preserve, then extend

1. **Harden Oscar table admission**: digest verification in `add_table`, schema validation, explicit format/schema version names, and capability gating. Keep all existing fixture bytes and references.
2. **Freeze no new wire format yet**: resolve the 4-byte/8-byte resource budget design and publish golden vectors before any production encoder/decoder.
3. **Keep one Supervisor**: retain `ops/supervisor/` as authority; adapt telemetry enrollment and PR #18's useful caps into its worker/resource/lease/energy model.
4. **Keep one telemetry contract**: Go and Cloudflare are interchangeable storage/hosting adapters with shared contract tests.
5. **Close protocol freshness gap**: add a session nonce/snapshot identifier in a negotiated inventory-page version.
6. **Prove runtime separately**: deploy only after access is authorized; enroll a node; verify its authenticated heartbeat; then verify a receiver-acknowledged test message.

## 5. Non-negotiable continuity constraints

- No replacement of existing data formats just to make new components fit.
- No parallel Supervisor authority or duplicate grant ledger.
- No silent reinterpretation of resource-budget bits or table versions.
- No claim of live status from source code, CI, or a deployment event alone.
- New behavior must be additive, versioned, testable, and reversible.


## 6. Reconciliation update — 2026-12-08 (after PR #21)

This section supersedes the point-in-time branch and PR status in section 3 where they conflict. Earlier sections remain as the historical audit record.

- **PR #16 — Cloudflare telemetry backend:** merged to `main` as `9241dafcf1af668e0b8fa8cb19a82b74d7063f78`. The latest head `f24e8a8890fb6f5f119c673a3059f86bc50b164b` had successful Rust CI, Cloudflare Worker CI, and Go telemetry CI. This is a source merge only; no Cloudflare Worker or D1 database deployment is implied.
- **PR #18 — fail-closed Supervisor resource budgets:** retained open as a draft. It remains stacked on the pre-merge PR #16 head and must not be merged as-is. Its separate `supervisor_policy` / `worker_grants` model is not canonical.
- **PR #19 — free Cloudflare Supervisor deployment workflow:** merged. Deployment remains manual-dispatch only and requires operator-provided Cloudflare and GitHub secrets. No deployment was triggered by the merge.
- **PR #20 — this continuity audit:** merged.
- **PR #21 — canonical control-plane integration contract:** merged.
- **Canonical Supervisor:** `ops/supervisor/` on `main`. It remains the sole policy/lease authority. Preserve its worker, project, resource, exact-scope grant, expiring lease, energy-credit, and audit model.

### Reconciliation decisions

1. Treat the Cloudflare Worker under `ops/network-status/cloudflare/` as an additional backend for the existing telemetry contract. Keep the Go collector as the local/offline reference implementation.
2. Do not merge PR #18's parallel grant tables or supervisor endpoints. Port only its useful bounded CPU, memory, daily-runtime, and read/report capability constraints into the canonical `ops/supervisor/` model with additive schema changes and explicit tests.
3. Add an explicit mapping between authenticated telemetry node IDs and canonical Supervisor worker IDs. Enrollment alone must not create a worker grant or authorize execution.
4. Keep worker execution disabled until lease-checking adapters and host-level resource enforcement are separately implemented and verified.
5. Treat the merge of PR #16 as code integration only. Current deployment, node enrollment, authenticated heartbeat, public IP, and live machine status remain unverified.

### Canonical next implementation

Create one additive Supervisor integration change on top of current `main`: telemetry-node-to-worker mapping, conservative resource ceilings, and read/report-only scope support. Keep PR #18 as a draft reference until the port is reviewed and its unique constraints are covered by tests. Do not create a second Supervisor service, second policy ledger, or new wire format.
