package model

type MatchResult struct {
	Score   [2]int      `json:"score"`
	Rosters [2][]string `json:"rosters"`
}

type ResultTracker struct {
	result  MatchResult
	side    [4]int
	players map[string]int
	started bool
}

func (t *ResultTracker) Add(round RoundData) {
	if round.Winner != 2 && round.Winner != 3 {
		return
	}
	var current []PlayerState
	for _, frame := range round.Frames {
		if frame.Tick >= round.LiveTick && len(frame.Players) != 0 {
			current = frame.Players
			break
		}
	}
	if len(current) == 0 {
		return
	}
	if !t.started {
		t.players = make(map[string]int)
		t.side[2], t.side[3] = 0, 1
		t.result.Rosters = [2][]string{{}, {}}
		t.started = true
	} else {
		same, switched := 0, 0
		for _, p := range current {
			if p.Team != 2 && p.Team != 3 {
				continue
			}
			if group, ok := t.players[p.ID]; ok {
				if t.side[p.Team] == group {
					same++
				} else {
					switched++
				}
			}
		}
		if switched > same {
			t.side[2], t.side[3] = t.side[3], t.side[2]
		}
	}
	for _, p := range current {
		if p.Team != 2 && p.Team != 3 {
			continue
		}
		if _, ok := t.players[p.ID]; ok {
			continue
		}
		group := t.side[p.Team]
		t.players[p.ID] = group
		t.result.Rosters[group] = append(t.result.Rosters[group], p.ID)
	}
	t.result.Score[t.side[round.Winner]]++
}

func (t *ResultTracker) Result() *MatchResult {
	if !t.started {
		return nil
	}
	return &t.result
}
