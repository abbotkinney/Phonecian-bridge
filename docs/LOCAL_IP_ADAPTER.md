# Persistent local IP adapter

The `phonecian_core::ip_adapter` module provides bounded TCP advertisement
exchange. It is intentionally a transport adapter, not a peer identity system.

## Listener choices

- `serve_one`: accept and handle exactly one connection.
- `serve_connections`: handle a caller-selected finite number of sequential
  connections. A malformed or disconnected peer does not stop later accepts.
- `serve_until`: poll a nonblocking listener until the caller's shutdown
  predicate returns true. It handles one peer at a time; `poll_interval`
  bounds idle shutdown latency and `socket_timeout` bounds blocking peer I/O.

Each connection carries one fixed-size request and one bounded signed
advertisement response. Request and response frames use a four-byte big-endian
length prefix. The request body is fixed at 49 bytes. Response length is
validated against both the request limit and the 16 KiB protocol ceiling before
allocating the response buffer.

The client verifies the signed advertisement, requested origin and sequence
floor, then advances the durable replay high-water store before exposing the
packet. The replay store is single-writer: one process must own its path.
Reopen the same store across reconnects so replay state survives process restart.

## Security boundary

Plain TCP supplies neither encryption nor requester authentication. Do not
bind this adapter to a public interface or treat a reachable socket as an
authorized Phonecian peer. Use loopback/private binding behind a mutually
authenticated and authorized channel until a native transport security layer
is implemented. The request's origin selector is not proof of requester
identity or authorization.

## Operational limits

The listener is single-threaded and sequential. A slow peer occupies the
listener until socket I/O times out. Callers must choose conservative socket
timeouts, apply OS-level connection limits/firewall policy, and arrange
shutdown through the supplied predicate. There is no automatic discovery,
broadcast, retry queue, multi-peer scheduler, TLS, or LoRa/analog transport.

The loopback integration tests exercise independent TCP client/server sockets,
multiple sequential requests, a peer disconnect, graceful shutdown, origin
rejection, and durable replay advancement. They do not constitute a production
security audit or a multi-host deployment test.
