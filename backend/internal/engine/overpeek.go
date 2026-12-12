package engine

import (
	"math"

	"cs2viewer.local/companion/internal/model"
)

func separation(origin, first, second model.Vec) float64 {
	a, b := first.Sub(origin), second.Sub(origin)
	length := a.Length() * b.Length()
	if length <= 0 {
		return 0
	}
	return math.Acos(max(-1, min(1, a.Dot(b)/length))) * 180 / math.Pi
}

func (a *analysis) overpeek(d incident) {
	death := d.event.Tick
	if d.player.FlashRemaining > .35 {
		return
	}
	cover, player, enemy, ok := a.exposure(d, death-a.ticks(2))
	if !ok || a.geometry.Clear(player.Eye(), enemy.Eye()) || enemy.Position.Distance(d.enemy.Position) > 110 {
		return
	}
	distance_out := player.Position.Distance(d.player.Position)
	if distance_out < 20 || distance_out > 410 || a.utility_support(death-a.ticks(4), death, d.player, d.enemy) {
		return
	}
	for _, mate := range d.frame.Players {
		if mate.ID != d.player.ID && mate.Team == d.player.Team && mate.Position.Distance(d.player.Position) < 900 &&
			mate.FlashRemaining <= .35 && a.visible(d.frame, mate, d.enemy) {
			return
		}
	}
	for _, other := range d.frame.Players {
		if !other.Alive || other.Team != d.enemy.Team || other.ID == d.enemy.ID || other.FlashRemaining > .6 ||
			other.Position.Distance(d.player.Position) > 1800 || !a.visible(d.frame, d.player, other) ||
			!aiming(other, d.player, 48) {
			continue
		}
		angle := separation(d.player.Eye(), d.enemy.Eye(), other.Eye())
		if angle < 25 {
			continue
		}
		old_other, ok := cover.Player(other.ID)
		if !ok || !old_other.Alive || old_other.Position.Distance(other.Position) > 145 ||
			a.geometry.Clear(player.Eye(), old_other.Eye()) {
			continue
		}
		a.add(death, candidate{"OVERPEEK_MULTIPLE_ANGLES", "Major", "Stop at the first angle and clear it before exposing the second. Ask for a flash or trade if you need to swing wide.", []string{d.enemy.ID, other.ID},
			map[string]any{"cover_tick": cover.Tick, "angle_separation_degrees": math.Round(angle),
				"moved_from_cover_units": math.Round(distance_out), "visible_enemies": 2}})
		return
	}
}
