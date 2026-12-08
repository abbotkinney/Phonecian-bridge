// Command agent sends authenticated host health heartbeats to Phonecian's collector.
// It reads only local OS metadata; it never reads application payloads or credentials.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

type heartbeat struct {
	NodeID            string  `json:"node_id"`
	Role              string  `json:"role"`
	Hostname          string  `json:"hostname"`
	Version           string  `json:"version"`
	Commit            string  `json:"commit"`
	UptimeSeconds     uint64  `json:"uptime_seconds"`
	Load1             float64 `json:"load1"`
	MemoryUsedPercent float64 `json:"memory_used_percent"`
}

func main() {
	once := flag.Bool("once", false, "send one heartbeat and exit")
	interval := flag.Duration("interval", 30*time.Second, "heartbeat interval")
	flag.Parse()

	baseURL := strings.TrimRight(os.Getenv("PHONECIAN_COLLECTOR_URL"), "/")
	nodeID := os.Getenv("PHONECIAN_NODE_ID")
	token := os.Getenv("PHONECIAN_NODE_TOKEN")
	role := envOr("PHONECIAN_NODE_ROLE", "worker")
	version := envOr("PHONECIAN_NODE_VERSION", "0.1.0")
	commit := os.Getenv("PHONECIAN_NODE_COMMIT")
	if baseURL == "" || nodeID == "" || len(token) < 32 {
		fmt.Fprintln(os.Stderr, "set PHONECIAN_COLLECTOR_URL, PHONECIAN_NODE_ID, and a 32+ character PHONECIAN_NODE_TOKEN")
		os.Exit(2)
	}
	if *interval < 10*time.Second {
		fmt.Fprintln(os.Stderr, "minimum heartbeat interval is 10s")
		os.Exit(2)
	}

	client := &http.Client{Timeout: 10 * time.Second}
	send := func() error {
		hb, err := sample(nodeID, role, version, commit)
		if err != nil {
			return err
		}
		raw, err := json.Marshal(hb)
		if err != nil {
			return err
		}
		req, err := http.NewRequest(http.MethodPost, baseURL+"/v1/heartbeat", bytes.NewReader(raw))
		if err != nil {
			return err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusAccepted {
			return fmt.Errorf("collector rejected heartbeat: HTTP %d", resp.StatusCode)
		}
		fmt.Printf("heartbeat accepted for %s at %s\n", nodeID, time.Now().UTC().Format(time.RFC3339))
		return nil
	}

	if *once {
		if err := send(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	ticker := time.NewTicker(*interval)
	defer ticker.Stop()
	for {
		if err := send(); err != nil {
			fmt.Fprintln(os.Stderr, "heartbeat failed:", err)
		}
		<-ticker.C
	}
}

func sample(nodeID, role, version, commit string) (heartbeat, error) {
	host, err := os.Hostname()
	if err != nil {
		return heartbeat{}, err
	}
	uptime, err := readUptime()
	if err != nil {
		return heartbeat{}, err
	}
	load, err := readLoad1()
	if err != nil {
		return heartbeat{}, err
	}
	mem, err := readMemoryUsedPercent()
	if err != nil {
		return heartbeat{}, err
	}
	return heartbeat{NodeID: nodeID, Role: role, Hostname: host, Version: version, Commit: commit, UptimeSeconds: uptime, Load1: load, MemoryUsedPercent: mem}, nil
}

func readUptime() (uint64, error) {
	raw, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return 0, err
	}
	fields := strings.Fields(string(raw))
	if len(fields) == 0 {
		return 0, errors.New("invalid /proc/uptime")
	}
	seconds, err := strconv.ParseFloat(fields[0], 64)
	if err != nil || seconds < 0 {
		return 0, errors.New("invalid uptime value")
	}
	return uint64(seconds), nil
}

func readLoad1() (float64, error) {
	raw, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return 0, err
	}
	fields := strings.Fields(string(raw))
	if len(fields) == 0 {
		return 0, errors.New("invalid /proc/loadavg")
	}
	return strconv.ParseFloat(fields[0], 64)
}

func readMemoryUsedPercent() (float64, error) {
	raw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0, err
	}
	values := map[string]uint64{}
	for _, line := range strings.Split(string(raw), "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 && (fields[0] == "MemTotal:" || fields[0] == "MemAvailable:") {
			v, err := strconv.ParseUint(fields[1], 10, 64)
			if err != nil {
				return 0, err
			}
			values[strings.TrimSuffix(fields[0], ":")] = v
		}
	}
	total, okTotal := values["MemTotal"]
	available, okAvailable := values["MemAvailable"]
	if !okTotal || !okAvailable || total == 0 || available > total {
		return 0, errors.New("memory data unavailable in /proc/meminfo")
	}
	return float64(total-available) * 100 / float64(total), nil
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

// Keep exec imported only as a reminder that the agent intentionally does not shell out.
var _ = exec.ErrNotFound
