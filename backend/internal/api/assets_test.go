package api

import (
	"context"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
)

func TestCompanionVisualAssets(t *testing.T) {
	assets := t.TempDir()
	site := fstest.MapFS{
		"index.html":                    {Data: []byte("import")},
		"replay.html":                   {Data: []byte("replay")},
		"radar/de_mirage/manifest.json": {Data: []byte(`{"radar_only":true}`)},
		"radar/de_mirage/radar.png":     {Data: []byte("bundled radar")},
	}
	handler, err := New(context.Background(), t.TempDir(), assets, "38472", site)
	if err != nil {
		t.Fatal(err)
	}
	check := func(path string, code int, body string) {
		t.Helper()
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest("GET", "http://localhost:38472"+path, nil))
		if response.Code != code || code == 200 && response.Body.String() != body {
			t.Fatalf("%s: got %d %q, want %d %q", path, response.Code, response.Body.String(), code, body)
		}
	}
	check("/", 200, "import")
	check("/match/123", 200, "replay")
	check("/maps/de_mirage/manifest.json", 200, `{"radar_only":true}`)
	check("/maps/de_mirage/radar.png", 200, "bundled radar")
	check("/maps/de_mirage/world.glb", 404, "")
	put := func(path, value string) {
		t.Helper()
		file := filepath.Join(assets, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	put("maps/de_mirage/manifest.json", `{"files":{"world.glb":{}}}`)
	put("maps/de_mirage/world.glb", "world")
	put("players/ct.glb", "player")
	put("players/hidden.txt", "private")
	check("/maps/de_mirage/manifest.json", 200, `{"files":{"world.glb":{}}}`)
	check("/maps/de_mirage/world.glb", 200, "world")
	check("/players/ct.glb", 200, "player")
	check("/players/hidden.txt", 404, "")
}

func TestMissingOptionalManifestIsNoContent(t *testing.T) {
	handler, err := New(context.Background(), t.TempDir(), t.TempDir(), "38472", nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, endpoint := range []string{"/weapons/manifest.json", "/sounds/manifest.json", "/viewmodels/manifest.json", "/effects/manifest.json"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest("GET", "http://localhost:38472"+endpoint, nil))
		if response.Code != 204 || response.Body.Len() != 0 || response.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: got %d, %q", endpoint, response.Code, response.Body.String())
		}
	}
}
