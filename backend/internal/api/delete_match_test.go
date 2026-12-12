package api

import (
	"context"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestDeleteOnlySavedCompanionCopy(t *testing.T) {
	data := t.TempDir()
	original := filepath.Join(t.TempDir(), "original.dem")
	if err := os.WriteFile(original, []byte("demo"), 0600); err != nil {
		t.Fatal(err)
	}
	match := filepath.Join(data, "fixture")
	if err := os.Mkdir(match, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(match, "match.json"), []byte(`{"id":"fixture","map":"de_mirage"}`), 0600); err != nil {
		t.Fatal(err)
	}
	handler, err := New(context.Background(), data, t.TempDir(), "38472", nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, check := range []struct {
		method, path, origin string
		header               bool
		code                 int
	}{
		{"DELETE", "/api/matches/fixture", "", false, 403},
		{"DELETE", "/api/matches/fixture", "chrome-extension://abcdefghijklmnopabcdefghijklmnop", true, 403},
		{"GET", "/api/matches/fixture", "", false, 200},
		{"DELETE", "/api/matches/fixture", "http://localhost:38472", true, 200},
		{"GET", "/api/matches/fixture", "", false, 404},
		{"DELETE", "/api/matches/fixture", "", true, 404},
	} {
		request := httptest.NewRequest(check.method, "http://localhost:38472"+check.path, nil)
		request.Header.Set("Origin", check.origin)
		if check.header {
			request.Header.Set("X-CS2-Viewer", "1")
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != check.code {
			t.Fatalf("%+v got %d: %s", check, response.Code, response.Body)
		}
	}
	if entries, err := os.ReadDir(data); err != nil || len(entries) != 0 {
		t.Fatalf("companion data was not cleaned: %v %v", entries, err)
	}
	if content, err := os.ReadFile(original); err != nil || string(content) != "demo" {
		t.Fatal("original file changed")
	}
}
