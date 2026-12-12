package demoparser

import "testing"

func TestCS2PlayerColors(t *testing.T) {
	names := []string{"blue", "green", "yellow", "orange", "purple"}
	for index, name := range names {
		if got := cs2_player_color(index); got != name {
			t.Errorf("index %d: got %q, want %q", index, got, name)
		}
	}
	if cs2_player_color(-1) != "" || cs2_player_color(5) != "" {
		t.Fatal("accepted missing color")
	}
}
