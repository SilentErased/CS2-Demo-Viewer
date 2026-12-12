package engine

import (
	"math"

	"cs2viewer.local/companion/internal/model"
)

func (a *analysis) weapon_swap() {
	if a.geometry == nil {
		return
	}
	last := -a.ticks(25)
	next_sample := a.round.LiveTick
	for _, frame := range a.frames(a.round.LiveTick, a.round.EndTick) {
		if frame.Tick-last < a.ticks(20) || frame.Tick < next_sample {
			continue
		}
		next_sample = frame.Tick + max(1, a.ticks(.25))
		player, ok := frame.Player(a.target)
		if !ok || !player.Alive || player.FlashRemaining > .2 {
			continue
		}
		mates := []model.PlayerState{}
		for _, p := range frame.Players {
			if p.Alive && p.Team == player.Team && p.ID != player.ID {
				mates = append(mates, p)
			}
		}
		if len(mates) != 1 {
			continue
		}
		mate := mates[0]
		distance := mate.Position.Distance(player.Position)
		if distance > 260 || mate.FlashRemaining > .2 || !a.visible(frame, player, mate) {
			continue
		}
		low, high := player, mate
		if low.Health > high.Health {
			low, high = high, low
		}
		if low.Health > 25 || high.Health-low.Health < 35 || high.Weapon != "weapon_awp" ||
			(low.Weapon != "weapon_ak47" && low.Weapon != "weapon_m4a1" && low.Weapon != "weapon_m4a1_silencer") {
			continue
		}
		if high.Reloading || low.Reloading || high.Defusing || low.Defusing {
			continue
		}
		active_fight := false
		for _, combat := range a.events(frame.Tick-a.ticks(1.5), frame.Tick) {
			if combat.Kind == "weapon_fire" && (combat.Actor == low.ID || combat.Actor == high.ID) ||
				combat.Kind == "player_hurt" && (combat.Target == low.ID || combat.Target == high.ID) {
				active_fight = true
				break
			}
		}
		remaining_enemies := 0
		for _, enemy := range frame.Players {
			if enemy.Team == player.Team || !enemy.Alive {
				continue
			}
			remaining_enemies++
			if enemy.Position.Distance(player.Position) < 750 || enemy.Position.Distance(mate.Position) < 750 ||
				a.visible(frame, enemy, player) || a.visible(frame, enemy, mate) {
				active_fight = true
				break
			}
		}
		if active_fight || remaining_enemies == 0 {
			continue
		}
		a.add(frame.Tick, candidate{"WEAPON_SWAP_OPTION", "Minor",
			"Consider giving the rifle to the healthier player to take first contact and moving the low-HP player onto the AWP for a protected long angle. Keep the current weapons if roles or the next fight favor them.",
			[]string{mate.ID}, map[string]any{"low_hp": low.Health, "high_hp": high.Health, "distance": math.Round(distance), "low_hp_weapon": low.Weapon, "high_hp_weapon": high.Weapon}})
		last = frame.Tick
	}
}
