package main

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	maxBodyBytes = 8 << 10
	maxNodes     = 256
	freshSeconds = 90
)

var nodeIDPattern = regexp.MustCompile(`^[a-zA-Z0-9._-]{1,64}$`)

type heartbeat struct {
	NodeID             string  `json:"node_id"`
	Role               string  `json:"role"`
	Hostname           string  `json:"hostname"`
	Version            string  `json:"version"`
	Commit             string  `json:"commit"`
	UptimeSeconds      uint64  `json:"uptime_seconds"`
	Load1              float64 `json:"load1"`
	MemoryUsedPercent  float64 `json:"memory_used_percent"`
}

type nodeRecord struct {
	NodeID            string    `json:"node_id"`
	Role              string    `json:"role"`
	Hostname          string    `json:"hostname"`
	Version           string    `json:"version"`
	Commit            string    `json:"commit"`
	UptimeSeconds     uint64    `json:"uptime_seconds"`
	Load1             float64   `json:"load1"`
	MemoryUsedPercent float64   `json:"memory_used_percent"`
	ReceivedAt        time.Time `json:"received_at"`
	TransportPeer     string    `json:"transport_peer"`
	Trust             string    `json:"trust"`
}

type diskState struct {
	SchemaVersion int                   `json:"schema_version"`
	Nodes         map[string]nodeRecord `json:"nodes"`
}

type collector struct {
	mu         sync.RWMutex
	nodes      map[string]nodeRecord
	nodeTokens map[string]string
	adminToken string
	statePath  string
	staticDir  string
}

func main() {
	admin := os.Getenv("PHONECIAN_ADMIN_TOKEN")
	if len(admin) < 32 {
		log.Fatal("PHONECIAN_ADMIN_TOKEN must be set to a random value of at least 32 characters")
	}
	tokens := map[string]string{}
	if raw := os.Getenv("PHONECIAN_NODE_TOKENS_JSON"); raw != "" {
		if err := json.Unmarshal([]byte(raw), &tokens); err != nil {
			log.Fatalf("PHONECIAN_NODE_TOKENS_JSON is invalid JSON: %v", err)
		}
	}
	for id, token := range tokens {
		if !nodeIDPattern.MatchString(id) || len(token) < 32 {
			log.Fatalf("node token for %q must use a valid node ID and be at least 32 characters", id)
		}
	}

	c := &collector{
		nodes: map[string]nodeRecord{}, nodeTokens: tokens,
		adminToken: admin, statePath: envOr("PHONECIAN_STATE_FILE", "./data/network-status.json"),
		staticDir: envOr("PHONECIAN_STATIC_DIR", "./static"),
	}
	if err := c.load(); err != nil {
		log.Fatalf("load state: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", c.health)
	mux.HandleFunc("POST /v1/heartbeat", c.receiveHeartbeat)
	mux.HandleFunc("GET /v1/nodes", c.listNodes)
	mux.HandleFunc("GET /v1/snapshot", c.snapshot)
	mux.Handle("/", http.FileServer(http.Dir(c.staticDir)))

	server := &http.Server{
		Addr:              ":" + envOr("PORT", "8080"),
		Handler:           securityHeaders(mux),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	log.Printf("Phonecian telemetry collector listening on %s", server.Addr)
	log.Fatal(server.ListenAndServe())
}

func (c *collector) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "phonecian-network-status"})
}

func (c *collector) receiveHeartbeat(w http.ResponseWriter, r *http.Request) {
	body := http.MaxBytesReader(w, r.Body, maxBodyBytes)
	defer body.Close()
	var hb heartbeat
	dec := json.NewDecoder(body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&hb); err != nil {
		writeError(w, http.StatusBadRequest, "invalid heartbeat")
		return
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "request must contain one JSON object")
		return
	}
	if !validHeartbeat(hb) {
		writeError(w, http.StatusBadRequest, "heartbeat fields are invalid")
		return
	}
	expected, ok := c.nodeTokens[hb.NodeID]
	if !ok || !bearerMatches(r.Header.Get("Authorization"), expected) {
		writeError(w, http.StatusUnauthorized, "unauthorized node")
		return
	}

	peer := transportPeer(r.RemoteAddr)
	now := time.Now().UTC()
	record := nodeRecord{
		NodeID: hb.NodeID, Role: hb.Role, Hostname: hb.Hostname, Version: hb.Version,
		Commit: hb.Commit, UptimeSeconds: hb.UptimeSeconds, Load1: hb.Load1,
		MemoryUsedPercent: hb.MemoryUsedPercent, ReceivedAt: now,
		TransportPeer: peer, Trust: "authenticated_node; transport_peer_observed",
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if _, exists := c.nodes[hb.NodeID]; !exists && len(c.nodes) >= maxNodes {
		writeError(w, http.StatusServiceUnavailable, "node registry is full")
		return
	}
	previous, existed := c.nodes[hb.NodeID]
	c.nodes[hb.NodeID] = record
	if err := c.persistLocked(); err != nil {
		if existed {
			c.nodes[hb.NodeID] = previous
		} else {
			delete(c.nodes, hb.NodeID)
		}
		writeError(w, http.StatusInternalServerError, "could not persist heartbeat")
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"accepted": true, "node_id": hb.NodeID, "received_at": now})
}

func (c *collector) listNodes(w http.ResponseWriter, r *http.Request) {
	if !bearerMatches(r.Header.Get("Authorization"), c.adminToken) {
		writeError(w, http.StatusUnauthorized, "admin authentication required")
		return
	}
	writeJSON(w, http.StatusOK, c.currentSnapshot())
}

func (c *collector) snapshot(w http.ResponseWriter, r *http.Request) {
	if !bearerMatches(r.Header.Get("Authorization"), c.adminToken) {
		writeError(w, http.StatusUnauthorized, "admin authentication required")
		return
	}
	writeJSON(w, http.StatusOK, c.currentSnapshot())
}

func (c *collector) currentSnapshot() map[string]any {
	c.mu.RLock()
	defer c.mu.RUnlock()
	now := time.Now().UTC()
	nodes := make([]map[string]any, 0, len(c.nodes))
	for _, n := range c.nodes {
		age := now.Sub(n.ReceivedAt)
		status := "stale"
		if age >= 0 && age <= freshSeconds*time.Second {
			status = "fresh"
		}
		nodes = append(nodes, map[string]any{
			"node_id": n.NodeID, "role": n.Role, "hostname": n.Hostname,
			"version": n.Version, "commit": n.Commit, "uptime_seconds": n.UptimeSeconds,
			"load1": n.Load1, "memory_used_percent": n.MemoryUsedPercent,
			"received_at": n.ReceivedAt, "age_seconds": int64(age.Seconds()),
			"status": status, "transport_peer": n.TransportPeer, "trust": n.Trust,
		})
	}
	return map[string]any{
		"schema_version": 1, "generated_at": now, "freshness_seconds": freshSeconds,
		"nodes": nodes, "node_count": len(nodes),
	}
}

func (c *collector) load() error {
	raw, err := os.ReadFile(c.statePath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var state diskState
	if err := json.Unmarshal(raw, &state); err != nil {
		return fmt.Errorf("state file is malformed: %w", err)
	}
	if state.SchemaVersion != 1 || len(state.Nodes) > maxNodes {
		return errors.New("state file schema or node count is unsupported")
	}
	for id, n := range state.Nodes {
		if !nodeIDPattern.MatchString(id) || id != n.NodeID || n.ReceivedAt.IsZero() {
			return errors.New("state file contains an invalid node record")
		}
	}
	c.nodes = state.Nodes
	if c.nodes == nil {
		c.nodes = map[string]nodeRecord{}
	}
	return nil
}

func (c *collector) persistLocked() error {
	state := diskState{SchemaVersion: 1, Nodes: c.nodes}
	raw, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(c.statePath)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	tmp := c.statePath + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	if _, err = f.Write(raw); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if closeErr != nil {
		_ = os.Remove(tmp)
		return closeErr
	}
	if err := os.Rename(tmp, c.statePath); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if d, err := os.Open(dir); err == nil {
		_ = d.Sync()
		_ = d.Close()
	}
	return nil
}

func validHeartbeat(h heartbeat) bool {
	return nodeIDPattern.MatchString(h.NodeID) &&
		bounded(h.Role, 1, 64) && bounded(h.Hostname, 1, 128) &&
		bounded(h.Version, 1, 64) && bounded(h.Commit, 0, 64) &&
		h.Load1 >= 0 && h.Load1 <= 100000 &&
		h.MemoryUsedPercent >= 0 && h.MemoryUsedPercent <= 100
}

func bounded(s string, min, max int) bool { return len(s) >= min && len(s) <= max }

func bearerMatches(header, expected string) bool {
	if expected == "" || !strings.HasPrefix(header, "Bearer ") {
		return false
	}
	got := strings.TrimPrefix(header, "Bearer ")
	return len(got) == len(expected) && subtle.ConstantTimeCompare([]byte(got), []byte(expected)) == 1
}

func transportPeer(remote string) string {
	host, _, err := net.SplitHostPort(remote)
	if err != nil {
		return remote
	}
	return host
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
