package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReadMemoryUsedPercentFromProcFixture(t *testing.T) {
	dir := t.TempDir()
	fixture := "MemTotal:       1000 kB\nMemAvailable:    250 kB\n"
	path := filepath.Join(dir, "meminfo")
	if err := os.WriteFile(path, []byte(fixture), 0600); err != nil {
		t.Fatal(err)
	}
	// Parsing is kept in a pure helper so tests never need to alter host procfs.
	got, err := parseMemoryUsedPercent(fixture)
	if err != nil {
		t.Fatal(err)
	}
	if got != 75 {
		t.Fatalf("got %v, want 75", got)
	}
}
