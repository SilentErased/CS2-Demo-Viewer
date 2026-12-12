package model

import "testing"

func TestScoreFollowsRosterAfterSwitch(t *testing.T) {
	var tracker ResultTracker
	round := func(a, b, winner int) RoundData {
		return RoundData{Round: Round{LiveTick: 10, Winner: winner},
			Frames: []Frame{{Tick: 10, Players: []PlayerState{{ID: "a", Team: a}, {ID: "b", Team: b}}}}}
	}
	tracker.Add(round(2, 3, 2))
	tracker.Add(round(3, 2, 3))
	tracker.Add(round(3, 2, 2))
	result := tracker.Result()
	if result.Score != [2]int{2, 1} || result.Rosters[0][0] != "a" {
		t.Fatalf("wrong result: %+v", result)
	}
}
