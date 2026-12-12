package api

import "testing"

func TestSteamProfileSelection(t *testing.T) {
	profiles, active := steam_profiles(`"users" {
		"76561198000000001" { "AccountName" "private-account" "PersonaName" "First" "MostRecent" "0" }
		"76561198000000002" { "AccountName" "second" "PersonaName" "Second" "MostRecent" "1" }
	}`, "PRIVATE-ACCOUNT")
	if len(profiles) != 2 || profiles[0].Name != "First" || active != profiles[0].ID {
		t.Fatalf("unexpected identity: %v %q", profiles, active)
	}
	_, recent := steam_profiles(`"76561198000000001" { "MostRecent" "0" } "76561198000000002" { "MostRecent" "1" }`, "")
	if recent != "76561198000000002" {
		t.Fatal(recent)
	}
}
