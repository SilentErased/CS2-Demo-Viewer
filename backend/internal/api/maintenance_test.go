package api

import (
	"context"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestMaintenanceKeepsOriginals(t *testing.T) {
	data, assets := t.TempDir(), t.TempDir()
	put := func(root, name, content string) {
		t.Helper()
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	put(data, "fixture/match.json", `{"id":"fixture","map":"de_mirage"}`)
	put(data, "fixture/result.json", "{}")
	put(data, "original.dem", "untouched")
	put(assets, "maps/de_mirage/world.glb", "world")
	put(assets, "raw/de_mirage/world.glb", "raw map")
	put(assets, "raw/players/player.glb", "raw player")
	put(assets, "players/ct.glb", "player")
	handler, err := New(context.Background(), data, assets, "38472", nil)
	if err != nil {
		t.Fatal(err)
	}
	clear_group := func(group string, allowed bool, code int) {
		t.Helper()
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "http://localhost:38472/api/storage/clear/"+group, nil)
		if allowed {
			req.Header.Set("X-CS2-Viewer", "1")
		}
		handler.ServeHTTP(rr, req)
		if rr.Code != code {
			t.Fatalf("%s: got %d with body %s", group, rr.Code, rr.Body.String())
		}
	}
	exists := func(root, path string, want bool) {
		t.Helper()
		if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(path))); (err == nil) != want {
			t.Fatalf("unexpected state for %s: %v", path, err)
		}
	}
	clear_group("demos", false, 403)
	clear_group("cache", true, 200)
	exists(data, "fixture/result.json", false)
	exists(data, "fixture/match.json", true)
	clear_group("maps", true, 200)
	exists(assets, "raw/de_mirage", false)
	exists(assets, "raw/players", true)
	exists(assets, "players/ct.glb", true)
	clear_group("demos", true, 200)
	exists(data, "fixture", false)
	exists(data, "original.dem", true)
}
