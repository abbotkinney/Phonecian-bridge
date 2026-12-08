package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

const testNodeToken = "0123456789abcdef0123456789abcdef"
const testAdminToken = "abcdef0123456789abcdef0123456789"

func testCollector(t *testing.T) *collector {
	t.Helper()
	return &collector{
		nodes:      map[string]nodeRecord{},
		nodeTokens: map[string]string{"mother": testNodeToken},
		adminToken: testAdminToken,
		statePath:  filepath.Join(t.TempDir(), "data", "state.json"),
		staticDir:  t.TempDir(),
	}
}

func TestHeartbeatRequiresNodeToken(t *testing.T) {
	c := testCollector(t)
	body := validBody(t)
	req := httptest.NewRequest(http.MethodPost, "/v1/heartbeat", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	c.receiveHeartbeat(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("got %d, want 401", rec.Code)
	}
}

func TestHeartbeatPersistsAuthenticatedNode(t *testing.T) {
	c := testCollector(t)
	body := validBody(t)
	req := httptest.NewRequest(http.MethodPost, "/v1/heartbeat", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+testNodeToken)
	req.RemoteAddr = "203.0.113.7:12345"
	rec := httptest.NewRecorder()
	c.receiveHeartbeat(rec, req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("got %d: %s, want 202", rec.Code, rec.Body.String())
	}
	if c.nodes["mother"].TransportPeer != "203.0.113.7" {
		t.Fatalf("transport peer not recorded: %+v", c.nodes["mother"])
	}
	reopened := testCollector(t)
	reopened.statePath = c.statePath
	if err := reopened.load(); err != nil {
		t.Fatal(err)
	}
	if _, ok := reopened.nodes["mother"]; !ok {
		t.Fatal("node record did not survive reopen")
	}
}

func TestAdminSnapshotRequiresAdminToken(t *testing.T) {
	c := testCollector(t)
	req := httptest.NewRequest(http.MethodGet, "/v1/nodes", nil)
	rec := httptest.NewRecorder()
	c.listNodes(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("got %d, want 401", rec.Code)
	}
	req = httptest.NewRequest(http.MethodGet, "/v1/nodes", nil)
	req.Header.Set("Authorization", "Bearer "+testAdminToken)
	rec = httptest.NewRecorder()
	c.listNodes(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("got %d, want 200", rec.Code)
	}
}

func TestNodeBecomesStale(t *testing.T) {
	c := testCollector(t)
	c.nodes["mother"] = nodeRecord{NodeID: "mother", ReceivedAt: time.Now().UTC().Add(-2 * time.Minute)}
	snapshot := c.currentSnapshot()
	nodes := snapshot["nodes"].([]map[string]any)
	if nodes[0]["status"] != "stale" {
		t.Fatalf("got %v, want stale", nodes[0]["status"])
	}
}

func TestRejectsUnknownJSONFields(t *testing.T) {
	c := testCollector(t)
	body := []byte(`{"node_id":"mother","role":"mother","hostname":"host","version":"1","commit":"","uptime_seconds":1,"load1":0,"memory_used_percent":1,"public_ip":"198.51.100.4"}`)
	req := httptest.NewRequest(http.MethodPost, "/v1/heartbeat", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+testNodeToken)
	rec := httptest.NewRecorder()
	c.receiveHeartbeat(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("got %d, want 400", rec.Code)
	}
}

func validBody(t *testing.T) []byte {
	t.Helper()
	h := heartbeat{NodeID: "mother", Role: "mother", Hostname: "test-host", Version: "0.1", UptimeSeconds: 120, Load1: 0.2, MemoryUsedPercent: 34.5}
	body, err := json.Marshal(h)
	if err != nil {
		t.Fatal(err)
	}
	return body
}
