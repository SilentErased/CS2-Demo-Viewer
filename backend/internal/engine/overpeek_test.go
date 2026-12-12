package engine

import (
	"testing"

	"cs2viewer.local/companion/internal/model"
)

func TestOverpeekRequiresTwoAnglesAndNoTradeSupport(t *testing.T) {
	player := model.PlayerState{ID: "p", Team: 2, Alive: true, Position: model.Vec{X: 50}, EyeHeight: 64}
	first := model.PlayerState{ID: "a", Team: 3, Alive: true, Position: model.Vec{X: 350, Y: 120}, Yaw: -158, EyeHeight: 64}
	second := model.PlayerState{ID: "b", Team: 3, Alive: true, Position: model.Vec{X: 320, Y: -150}, Yaw: 151, EyeHeight: 64}
	covered := player
	covered.Position.X = -50
	round := model.RoundData{
		Round: model.Round{Number: 1, StartTick: 100, LiveTick: 150, EndTick: 900},
		Frames: []model.Frame{
			{Tick: 550, Players: []model.PlayerState{covered, first, second}},
			{Tick: 575, Players: []model.PlayerState{covered, first, second}},
			{Tick: 599, Players: []model.PlayerState{player, first, second}},
		},
		Events: []model.Event{{Tick: 600, Kind: "player_death", Actor: first.ID, Target: player.ID}},
	}
	count := func(findings []model.Mistake) int {
		n := 0
		for _, finding := range findings {
			if finding.Code == "OVERPEEK_MULTIPLE_ANGLES" {
				n++
			}
		}
		return n
	}
	if count(Analyze(round, player.ID, 64, 100, wall{})) != 1 {
		t.Fatal("missing overpeek")
	}
	if count(Analyze(round, player.ID, 64, 100, nil)) != 0 {
		t.Fatal("overpeek inferred without geometry")
	}
	mate := player
	mate.ID = "mate"
	mate.Position.Y = 45
	round.Frames[2].Players = append(round.Frames[2].Players, mate)
	if count(Analyze(round, player.ID, 64, 100, wall{})) != 0 {
		t.Fatal("trade support should suppress finding")
	}
}
