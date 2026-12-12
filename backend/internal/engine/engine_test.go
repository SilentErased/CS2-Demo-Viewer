package engine

import (
	"testing"

	"cs2viewer.local/companion/internal/model"
)

type wall struct{}

func (wall) Clear(a, b model.Vec) bool { return a.X*b.X >= 0 }

func TestReviewWindowAndDeathEvidence(t *testing.T) {
	player := model.PlayerState{ID: "player", Team: 2, Alive: true, Weapon: "weapon_flashbang", Utility: 3}
	enemy := model.PlayerState{ID: "enemy", Team: 3, Alive: true, Position: model.Vec{X: 800}}
	round := model.RoundData{
		Round:  model.Round{Number: 2, StartTick: 64, LiveTick: 128, EndTick: 6200, Duration: 115},
		Frames: []model.Frame{{Tick: 5799, Players: []model.PlayerState{player, enemy}}},
		Events: []model.Event{
			{Kind: "player_flashed", Tick: 5750, Actor: player.ID, ActorTeam: player.Team, Target: player.ID, Duration: 2},
			{Kind: "player_death", Tick: 5800, Actor: enemy.ID, ActorTeam: enemy.Team, Target: player.ID, TargetTeam: player.Team},
		},
	}
	items := Analyze(round, player.ID, 64, 64, nil)
	codes := map[string]bool{}
	for _, mistake := range items {
		codes[mistake.Code] = true
		if mistake.Tick != 5800 || mistake.ReviewTick != 4520 {
			t.Errorf("%s: got incident %d and review %d", mistake.Code, mistake.Tick, mistake.ReviewTick)
		}
	}
	for _, name := range []string{"UTILITY_IN_HAND", "FULL_UTIL_DEATH", "BLIND_DEATH"} {
		if !codes[name] {
			t.Errorf("missing %s", name)
		}
	}
}

func TestExposureAndDuelRules(t *testing.T) {
	player := model.PlayerState{ID: "target", Team: 2, Alive: true, EyeHeight: 64, Position: model.Vec{X: 12},
		Velocity: model.Vec{Y: 110}, Weapon: "weapon_ak47"}
	covered := player
	covered.Position.X = -32
	enemy := model.PlayerState{ID: "enemy", Team: 3, Alive: true, Scoped: true, EyeHeight: 64, Position: model.Vec{X: 500}}
	plant := 2500
	round := model.RoundData{
		Round: model.Round{Number: 1, StartTick: 1, LiveTick: 10, EndTick: 3200, Duration: 115, BombSeconds: 40, PlantTick: &plant},
		Frames: []model.Frame{
			{Tick: 2830, Players: []model.PlayerState{player, enemy}},
			{Tick: 2950, Players: []model.PlayerState{covered, enemy}},
			{Tick: 2979, Players: []model.PlayerState{player, enemy}},
			{Tick: 2999, Players: []model.PlayerState{player, enemy}},
		},
		Events: []model.Event{
			{Kind: "weapon_fire", Tick: 2980, Actor: player.ID, ActorTeam: player.Team, Weapon: player.Weapon},
			{Kind: "player_death", Tick: 3000, Actor: enemy.ID, ActorTeam: enemy.Team, Target: player.ID, TargetTeam: player.Team, Weapon: "weapon_awp"},
		},
	}
	with_cover := Analyze(round, player.ID, 64, 1, wall{})
	codes := map[string]bool{}
	for _, mistake := range with_cover {
		codes[mistake.Code] = true
	}
	for _, name := range []string{"DRY_PEEK_AWP", "GREEDY_REPEEK", "MOVING_INACCURACY", "POST_PLANT_THROW"} {
		if !codes[name] {
			t.Errorf("missing %s", name)
		}
	}
	without_cover := Analyze(round, player.ID, 64, 1, nil)
	if len(without_cover) != 1 || without_cover[0].Code != "MOVING_INACCURACY" {
		t.Errorf("unexpected rule results without geometry: %v", without_cover)
	}
}

func TestTradeOpportunityAndResponse(t *testing.T) {
	target := model.PlayerState{ID: "target", Team: 2, Alive: true, EyeHeight: 64, Position: model.Vec{X: 12}}
	entry := model.PlayerState{ID: "entry", Team: 2, Alive: true, Position: model.Vec{X: 80}}
	enemy := model.PlayerState{ID: "enemy", Team: 3, Alive: true, EyeHeight: 64, Position: model.Vec{X: 450}}
	round := model.RoundData{
		Round:  model.Round{Number: 1, StartTick: 30, LiveTick: 40, EndTick: 430},
		Events: []model.Event{{Kind: "player_death", Tick: 160, Actor: enemy.ID, ActorTeam: enemy.Team, Target: entry.ID, TargetTeam: entry.Team}},
	}
	for tick := 159; tick < 200; tick++ {
		round.Frames = append(round.Frames, model.Frame{Tick: tick, Players: []model.PlayerState{target, entry, enemy}})
	}
	mistakes := Analyze(round, target.ID, 64, 30, wall{})
	if len(mistakes) != 1 || mistakes[0].Code != "MISSED_TRADE" || mistakes[0].ReviewTick != 30 {
		t.Fatalf("unexpected trade findings: %v", mistakes)
	}
	round.Events = append(round.Events, model.Event{Kind: "player_hurt", Tick: 180, Actor: target.ID, Target: enemy.ID})
	if mistakes := Analyze(round, target.ID, 64, 30, wall{}); len(mistakes) != 0 {
		t.Errorf("engagement should satisfy the trade rule: %v", mistakes)
	}
}

func TestOpeningDeathReloadAndBuyDesync(t *testing.T) {
	target := model.PlayerState{ID: "target", Team: 2, Alive: true, Weapon: "weapon_ak47", Spent: 2500,
		Position: model.Vec{X: 120}}
	enemy := model.PlayerState{ID: "enemy", Team: 3, Alive: true, Position: model.Vec{X: 900}}
	squad := []model.PlayerState{enemy}
	for i := range 4 {
		squad = append(squad,
			model.PlayerState{ID: string(rune('a' + i)), Team: 2, Alive: true, Position: model.Vec{X: -1700}, Money: 1300},
			model.PlayerState{ID: string(rune('w' + i)), Team: 3, Alive: true, Position: model.Vec{X: 1100}},
		)
	}
	frame := func(tick int, p model.PlayerState) model.Frame {
		return model.Frame{Tick: tick, Players: append([]model.PlayerState{p}, squad...)}
	}
	forward := target
	forward.Position.X = 550
	during_reload := forward
	during_reload.Reloading = true
	round := model.RoundData{
		Round:  model.Round{Number: 1, StartTick: 10, LiveTick: 100, EndTick: 3300, Duration: 115, Winner: 3},
		Frames: []model.Frame{frame(100, target), frame(2615, target), frame(2899, forward), frame(2999, during_reload)},
		Events: []model.Event{
			{Kind: "weapon_reload", Tick: 2900, Actor: target.ID, Weapon: target.Weapon},
			{Kind: "player_death", Tick: 3000, Actor: enemy.ID, ActorTeam: enemy.Team, Target: target.ID, TargetTeam: target.Team},
		},
	}
	got := Analyze(round, target.ID, 64, 10, nil)
	codes := map[string]bool{}
	for _, mistake := range got {
		codes[mistake.Code] = true
	}
	for _, name := range []string{"ISOLATED_DEATH", "BAD_RELOAD_TIMING", "FORCE_BUY_DESYNC"} {
		if !codes[name] {
			t.Errorf("missing %s", name)
		}
	}
}

func TestGeometryIndependentCoaching(t *testing.T) {
	ammo := 0
	target := model.PlayerState{ID: "target", Team: 2, Alive: true, Weapon: "weapon_ak47", Ammo: &ammo,
		Inventory: []string{"weapon_c4"}, FlashRemaining: 0.75}
	enemy := model.PlayerState{ID: "enemy", Team: 3, Alive: true, Position: model.Vec{X: 400}}
	frame := func(tick int, player model.PlayerState) model.Frame {
		return model.Frame{Tick: tick, Players: []model.PlayerState{player, enemy}}
	}
	round := model.RoundData{
		Round:  model.Round{Number: 1, StartTick: 100, LiveTick: 100, EndTick: 6500, Winner: 3, Duration: 100},
		Frames: []model.Frame{frame(1900, target), frame(1999, target), frame(5731, target), frame(6499, target)},
		Events: []model.Event{{Tick: 2000, Kind: "player_death", Target: target.ID, Actor: enemy.ID}},
	}
	items := Analyze(round, target.ID, 64, 100, nil)
	codes := map[string]bool{}
	for _, item := range items {
		codes[item.Code] = true
	}
	if !codes["EXPOSED_WHILE_FLASHED"] || !codes["EMPTY_MAGAZINE_DUEL"] || codes["BOMB_CLOCK_EXPIRED"] {
		t.Fatalf("unexpected death findings: %v", items)
	}
	round.Events = nil
	items = Analyze(round, target.ID, 64, 100, nil)
	if len(items) != 1 || items[0].Code != "BOMB_CLOCK_EXPIRED" {
		t.Fatalf("unexpected clock findings: %v", items)
	}
}
