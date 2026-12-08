# CloudRAM runtime

Standard-library-only Python utility. Each startup refresh samples five foreign
countries without replacement, excluding CLOUDRAM_HOME_COUNTRY (default US),
generates local-language plus English search queries, best-effort searches
DuckDuckGo HTML, and checks HTTPS reference pages.

Run:
    python3 ops/cloudram/cloudram.py refresh
    python3 ops/cloudram/cloudram.py show
    python3 ops/cloudram/cloudram.py queries

CloudRAM is wired into the current Rust executable entry point (crates/bridge-sim/src/main.rs): it spawns ops/cloudram/startup.sh detached on each launch. The hook is non-fatal and single-instance guarded with flock where available. The current executable is bridge-sim, a simulator; a future production launcher must call the same hook when that launcher is introduced.

Status:
- candidate: not yet checked
- site_reachable: reference/signup/docs page responds
- unreachable / invalid_url / unsafe_redirect: hidden from active map and audited

IMPORTANT: active means the website is reachable, NOT that a VM is provisioned
or compute is usable. Actual compute requires an operator-controlled node
heartbeat and workload test. Discovery never logs in, creates accounts,
provisions, pays, scans ports, or executes discovered content. Search results
are untrusted candidates and need manual verification.
