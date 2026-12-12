package engine

import (
	"math"
	"slices"

	"cs2viewer.local/companion/internal/model"
)

func (a *analysis) combat_context(d incident) {
	if !d.has_enemy {
		return
	}
	death := d.event.Tick
	if d.player.FlashRemaining >= .35 && !slices.ContainsFunc(a.results, func(item model.Mistake) bool {
		return item.Tick == death && item.Code == "BLIND_DEATH"
	}) {
		a.add(death, candidate{"EXPOSED_WHILE_FLASHED", "Minor", "Break contact when a flash lands. Move behind cover before trying to re-engage.", []string{d.enemy.ID},
			map[string]any{"flash_seconds_remaining": d.player.FlashRemaining}})
	}
	if d.player.Airborne && d.player.Velocity.Speed() >= 90 && d.player.Weapon != "" {
		for _, shot := range a.events(max(d.start, death-a.ticks(.75)), death) {
			if shot.Kind != "weapon_fire" || shot.Actor != a.target {
				continue
			}
			frame, ok := a.before(shot.Tick)
			if !ok {
				continue
			}
			p, ok := frame.Player(a.target)
			if _, rifle := max_speed[shot.Weapon]; !rifle || !ok || !p.Airborne {
				continue
			}
			a.add(death, candidate{"AIRBORNE_RIFLE_SHOT", "Minor", "Land before taking an aimed shot, or use the jump to gather information and disengage.", []string{d.enemy.ID},
				map[string]any{"shot_tick": shot.Tick, "weapon": shot.Weapon}})
			break
		}
	}
	if d.player.Ammo == nil || *d.player.Ammo != 0 || d.player.Reloading || d.player.Position.Distance(d.enemy.Position) > 950 {
		return
	}
	if _, rifle := max_speed[d.player.Weapon]; !rifle {
		return
	}
	for _, shot := range a.events(max(d.start, death-a.ticks(.8)), death) {
		if shot.Actor == a.target && shot.Kind == "weapon_fire" {
			return
		}
	}
	var earliest int
	for _, frame := range a.frames(max(d.start, death-a.ticks(4)), death-1) {
		sample, ok := frame.Player(a.target)
		if ok && sample.Alive && sample.Weapon == d.player.Weapon && sample.Ammo != nil && *sample.Ammo == 0 {
			if earliest == 0 {
				earliest = frame.Tick
			}
		} else {
			earliest = 0
		}
	}
	if earliest == 0 || death-earliest < a.ticks(1.1) {
		return
	}
	a.add(death, candidate{"EMPTY_MAGAZINE_DUEL", "Major", "Switch to your sidearm or take cover to reload before taking the next fight.", []string{d.enemy.ID},
		map[string]any{"empty_for_seconds": float64(death-earliest) / a.rate, "weapon": d.player.Weapon}})
}

func (a *analysis) clock_loss() {
	round := a.round
	if round.Winner != 3 || round.PlantTick != nil || round.Duration <= 0 ||
		math.Abs(float64(round.EndTick-round.LiveTick)/a.rate-round.Duration) > 1.25 {
		return
	}
	frame, ok := a.before(round.EndTick)
	if !ok {
		return
	}
	player, ok := frame.Player(a.target)
	if !ok || !player.Alive || player.Team != 2 || !slices.Contains(player.Inventory, "weapon_c4") {
		return
	}
	if slices.ContainsFunc(a.events(round.LiveTick, round.EndTick), func(event model.Event) bool {
		return event.Target == a.target && (event.Kind == "player_death" ||
			event.Kind == "player_hurt" && event.Tick >= round.EndTick-a.ticks(5))
	}) {
		return
	}
	check, ok := a.before(round.EndTick - a.ticks(12))
	if !ok {
		return
	}
	previous, ok := check.Player(a.target)
	if !ok || !previous.Alive || !slices.Contains(previous.Inventory, "weapon_c4") {
		return
	}
	a.add(round.EndTick, candidate{"BOMB_CLOCK_EXPIRED", "Major", "Call the execute earlier or hand off the bomb so the team can plant before time runs out.", nil,
		map[string]any{"held_bomb_for_final_seconds": 12}})
}
