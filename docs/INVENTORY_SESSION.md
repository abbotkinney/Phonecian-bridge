# Inventory reconciliation session receiver

The inventory session receiver assembles a single signed inventory snapshot
from independently signed pages.

## Guarantees

- Verifies each page with the Ed25519 decoder before processing.
- Binds all pages to the first accepted sender identity.
- Requires page indexes starting at zero with no gaps or reordering.
- Requires origin keys to be globally strictly increasing across pages.
- Rejects duplicates, sender changes, pages after completion, and configured
  page/entry limits.
- Does not expose the inventory snapshot until the final page is accepted.
- Validates each page before mutating session state.

## Caller responsibilities

The receiver must be owned by one authenticated transport session. Bind the
session to the expected peer identity from the transport handshake; do not
accept a sender merely because it signed its own page.

The caller must also impose a session deadline and byte budget, cancel abandoned
sessions, and independently verify each requested origin-signed advertisement
through durable replay protection before admission. Inventory high-water marks
are hints, not service authorization or proof of current reachability.

This is a state-machine primitive. It does not open sockets, exchange packets,
request advertisement bodies, or implement a complete synchronization loop.
