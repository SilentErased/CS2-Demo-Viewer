package assetsetup

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func TestPartialManifestReadiness(t *testing.T) {
	root := t.TempDir()
	setup := New(root)
	put := func(name, body string) {
		t.Helper()
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	put("maps/de_mirage/manifest.json", `{"files":{"world.glb":{"bytes":1},"hull.glb":{"bytes":1}}}`)
	put("maps/de_mirage/world.glb", "a")
	put("maps/de_mirage/hull.glb", "a")
	put("players/manifest.json", `{"ct":{"bytes":1},"t":{"bytes":1}}`)
	put("players/ct.glb", "a")
	put("players/t.glb", "a")
	put("sounds/manifest.json", `{"banks":{"shots":{"bytes":1}},"sounds":{"shot:ak47":{"bank":"shots"}}}`)
	state := setup.Status("de_mirage")
	if state.Status != "missing" || !state.ViewerReady || !slices.Contains(state.Missing, "sounds") {
		t.Fatalf("expected playable 3D with missing sound: %+v", state)
	}
	put("sounds/shots.webm", "a")
	setup.busy, setup.stage, setup.started = "de_mirage", "Exporting weapons", time.Now()
	state = setup.Status("de_mirage")
	if state.Status != "building" || !state.ViewerReady || state.Stage == "" || slices.Contains(state.Missing, "sounds") {
		t.Fatalf("expected stage and live availability: %+v", state)
	}
	setup.busy = ""
	setup.states["de_mirage"] = State{Status: "error", Message: "Weapon export failed"}
	state = setup.Start(context.Background(), "de_mirage", false)
	if state.Status != "partial" || !state.ViewerReady || state.Message == "" {
		t.Fatalf("expected a partial result with an actionable error: %+v", state)
	}
}

func TestExportProgressAcrossWrites(t *testing.T) {
	var stage string
	log := log_tail{on_stage: func(next string) { stage = next }}
	log.Write([]byte("log\n[asset-st"))
	log.Write([]byte("age] Exporting weapons\r\n"))
	if stage != "Exporting weapons" {
		t.Fatalf("stage = %q", stage)
	}
}

func TestMaintenanceCannotClearActiveExport(t *testing.T) {
	setup := New(t.TempDir())
	setup.busy = "de_mirage"
	if removed, err := setup.Clear("maps"); removed != 0 || err != ErrExportActive {
		t.Fatalf("unexpected active export maintenance result: %d %v", removed, err)
	}
}
