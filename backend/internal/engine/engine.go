package engine

import (
	"fmt"
	"math"
	"slices"
	"sort"

	"cs2viewer.local/companion/internal/model"
)

type Geometry interface {
	Clear(model.Vec, model.Vec) bool
}

type analysis struct {
	round    model.RoundData
	target   string
	rate     float64
	origin   int
	geometry Geometry
	results  []model.Mistake
}

type incident struct {
	event     model.Event
	frame     model.Frame
	player    model.PlayerState
	enemy     model.PlayerState
	has_enemy bool
	start     int
}

type candidate struct {
	code, severity, feedback string
	related                  []string
	evidence                 map[string]any
}

var max_speed = map[string][2]float64{
	"weapon_ak47": {215, 215}, "weapon_m4a1": {225, 225}, "weapon_m4a1_silencer": {225, 225},
	"weapon_galilar": {215, 215}, "weapon_famas": {220, 220}, "weapon_sg556": {210, 150},
	"weapon_aug": {220, 150}, "weapon_awp": {200, 100}, "weapon_ssg08": {230, 230},
	"weapon_scar20": {215, 120}, "weapon_g3sg1": {215, 120},
}

var reload_seconds = map[string]float64{
	"weapon_ak47": 2.43, "weapon_m4a1": 3.07, "weapon_m4a1_silencer": 3.07,
	"weapon_galilar": 3.03, "weapon_famas": 3.30, "weapon_sg556": 2.77, "weapon_aug": 3.77,
	"weapon_awp": 3.67, "weapon_ssg08": 3.67, "weapon_scar20": 3.07, "weapon_g3sg1": 4.67,
	"weapon_deagle": 2.20, "weapon_usp_silencer": 2.20, "weapon_glock": 2.27,
}

func Analyze(round model.RoundData, target string, rate float64, origin int, geometry Geometry) []model.Mistake {
	a := analysis{round: round, target: target, rate: rate, origin: origin, geometry: geometry, results: []model.Mistake{}}
	if rate <= 0 || len(round.Frames) == 0 {
		return a.results
	}
	for _, e := range round.Events {
		if e.Tick < round.LiveTick || e.Tick > round.EndTick {
			continue
		}
		if e.Kind != "player_death" {
			continue
		}
		if e.Target != target {
			a.missed_trade(e)
			continue
		}
		frame, found := a.before(e.Tick)
		if !found || frame.Tick < round.LiveTick {
			continue
		}
		player, found := frame.Player(target)
		if !found || !player.Alive {
			continue
		}
		enemy, enemy_found := frame.Player(e.Actor)
		death := incident{event: e, frame: frame, player: player, enemy: enemy,
			has_enemy: enemy_found && enemy.Alive && enemy.Team != player.Team,
			start:     max(round.LiveTick, e.Tick-a.ticks(20))}
		a.death_rules(death)
	}
	if round.Winner == 2 || round.Winner == 3 {
		a.force_buy()
		a.clock_loss()
	}
	a.weapon_swap()
	slices.SortStableFunc(a.results, func(x, y model.Mistake) int { return x.Tick - y.Tick })
	return a.results
}

func (a *analysis) ticks(seconds float64) int { return int(math.Round(seconds * a.rate)) }

func (a *analysis) frames(start, end int) []model.Frame {
	if end < start {
		return nil
	}
	frames := a.round.Frames
	first := sort.Search(len(frames), func(i int) bool { return frames[i].Tick >= start })
	last := sort.Search(len(frames), func(i int) bool { return frames[i].Tick > end })
	return frames[first:last]
}

func (a *analysis) events(start, end int) []model.Event {
	if end < start {
		return nil
	}
	events := a.round.Events
	first := sort.Search(len(events), func(i int) bool { return events[i].Tick >= start })
	last := sort.Search(len(events), func(i int) bool { return events[i].Tick > end })
	return events[first:last]
}

func (a *analysis) before(tick int) (model.Frame, bool) {
	frames := a.round.Frames
	i := sort.Search(len(frames), func(i int) bool { return frames[i].Tick >= tick }) - 1
	if i < 0 || tick-frames[i].Tick > a.ticks(0.25) {
		return model.Frame{}, false
	}
	return frames[i], true
}

func (a *analysis) add(tick int, item candidate) {
	related := []string{}
	for _, id := range item.related {
		if id != "" && id != a.target && !slices.Contains(related, id) {
			related = append(related, id)
		}
	}
	a.results = append(a.results, model.Mistake{
		ID:   fmt.Sprintf("%d-%d-%s-%d", a.round.Number, tick, item.code, len(a.results)),
		Code: item.code, Severity: item.severity, Feedback: item.feedback, RelatedIDs: related,
		PlayerID: a.target, Round: a.round.Number, Tick: tick,
		ReviewTick: max(a.round.StartTick, tick-a.ticks(20)), Seconds: float64(tick-a.origin) / a.rate,
		Evidence: item.evidence,
	})
}

func (a *analysis) visible(frame model.Frame, from, to model.PlayerState) bool {
	if a.geometry == nil || !from.Alive || !to.Alive {
		return false
	}
	begin, end := from.Eye(), to.Eye()
	delta := end.Sub(begin)
	length_squared := delta.Dot(delta)
	if length_squared < 1 {
		return false
	}
	for _, smoke := range frame.Smokes {
		t := min(1, max(0, smoke.Position.Sub(begin).Dot(delta)/length_squared))
		if begin.Add(delta.Scale(t)).Distance(smoke.Position) < model.SmokeRadius {
			return false
		}
	}
	return a.geometry.Clear(begin, end)
}

func aiming(from, to model.PlayerState, degrees float64) bool {
	delta := to.Eye().Sub(from.Eye())
	return delta.Length() > 0 && from.Aim().Dot(delta.Scale(1/delta.Length())) >= math.Cos(degrees*math.Pi/180)
}

func (a *analysis) utility_support(start, end int, player model.PlayerState, enemy model.PlayerState) bool {
	for _, e := range a.events(start, end) {
		if e.ActorTeam != player.Team || e.Position == nil {
			continue
		}
		distance := min(e.Position.Distance(player.Position), e.Position.Distance(enemy.Position))
		switch e.Kind {
		case "flash_explode":
			if distance <= 700 && (a.geometry == nil || a.geometry.Clear(*e.Position, enemy.Eye())) {
				return true
			}
		case "smoke_start":
			if distance <= 500 {
				return true
			}
		case "utility_throw":
			if e.Actor == player.ID && (e.Weapon == "weapon_smokegrenade" || e.Weapon == "weapon_flashbang") {
				return true
			}
		}
	}
	return false
}

func (a *analysis) missed_trade(e model.Event) {
	if a.geometry == nil || e.Actor == "" || e.Target == "" || e.ActorTeam == e.TargetTeam {
		return
	}
	frame, ok := a.before(e.Tick)
	if !ok {
		return
	}
	player, ok := frame.Player(a.target)
	victim, victim_ok := frame.Player(e.Target)
	enemy, enemy_ok := frame.Player(e.Actor)
	if !ok || !victim_ok || !enemy_ok || !player.Alive || player.Team != victim.Team || enemy.Team == player.Team {
		return
	}
	distance := player.Position.Distance(victim.Position)
	same_callout := player.Callout != "" && player.Callout == victim.Callout
	if distance >= 1200 && !same_callout && !a.visible(frame, player, enemy) {
		return
	}
	end := e.Tick + a.ticks(3.5)
	if end > a.round.EndTick {
		return
	}
	for _, reply := range a.events(e.Tick, end) {
		if reply.Kind == "player_death" && (reply.Target == player.ID || reply.Target == enemy.ID) {
			return
		}
		if reply.Actor == player.ID && reply.Target == enemy.ID && reply.Kind == "player_hurt" {
			return
		}
		if reply.Actor == player.ID && reply.Kind == "weapon_fire" {
			shot, ok := a.before(reply.Tick)
			if !ok {
				continue
			}
			shooter, shooter_ok := shot.Player(player.ID)
			opponent, opponent_ok := shot.Player(enemy.ID)
			if shooter_ok && opponent_ok && a.visible(shot, shooter, opponent) && aiming(shooter, opponent, 7) {
				return
			}
		}
	}
	exposure, prior := 0, -1
	for _, sample := range a.frames(e.Tick, end) {
		shooter, shooter_ok := sample.Player(player.ID)
		opponent, opponent_ok := sample.Player(enemy.ID)
		if shooter_ok && opponent_ok && shooter.FlashRemaining <= 0 && a.visible(sample, shooter, opponent) {
			if prior >= 0 && sample.Tick-prior <= a.ticks(.2) {
				exposure += sample.Tick - prior
			}
			prior = sample.Tick
		} else {
			prior = -1
		}
	}
	if exposure < a.ticks(.3) {
		return
	}
	a.add(e.Tick, candidate{"MISSED_TRADE", "Major", "Swing the same opponent with your entry player. Keep a clear line and commit while the opponent is recovering.", []string{victim.ID, enemy.ID},
		map[string]any{"teammate_distance": distance, "same_callout": same_callout, "visible_seconds": float64(exposure) / a.rate, "trade_window_seconds": 3.5}})
}

func (a *analysis) death_rules(d incident) {
	teammates := []string{d.event.Actor}
	e := d.event
	switch d.player.Weapon {
	case "weapon_flashbang", "weapon_smokegrenade", "weapon_hegrenade", "weapon_molotov", "weapon_incgrenade":
		a.add(e.Tick, candidate{"UTILITY_IN_HAND", "Major", "Prime grenades from cover, or have a teammate hold the angle until your weapon is ready.", teammates, map[string]any{"weapon": d.player.Weapon}})
	}
	time_left := a.round.Duration - float64(e.Tick-a.round.LiveTick)/a.rate
	if a.round.PlantTick != nil && *a.round.PlantTick <= e.Tick {
		time_left = a.round.BombSeconds - float64(e.Tick-*a.round.PlantTick)/a.rate
	}
	if time_left < 45 && d.player.Utility >= 3 {
		a.add(e.Tick, candidate{"FULL_UTIL_DEATH", "Minor", "Use a smoke to delay the push or coordinate a flash before taking this late-round duel.", teammates,
			map[string]any{"utility_count": d.player.Utility, "seconds_left": max(0, time_left)}})
	}
	a.blind(d)
	a.combat_context(d)
	if !d.has_enemy {
		return
	}
	a.moving_inaccuracy(d)
	a.isolated(d)
	a.bad_reload(d)
	if a.geometry == nil || e.ThroughSmoke {
		return
	}
	a.dry_peek(d)
	a.repeek(d)
	a.overpeek(d)
	a.post_plant(d)
}

func (a *analysis) blind(d incident) {
	history := a.events(d.start, d.event.Tick)
	for i := len(history) - 1; i >= 0; i-- {
		flash := history[i]
		if flash.Kind != "player_flashed" || flash.Target != a.target {
			continue
		}
		if flash.ActorTeam == d.player.Team && flash.Duration > 1.5 && float64(d.event.Tick-flash.Tick)/a.rate < flash.Duration {
			a.add(d.event.Tick, candidate{"BLIND_DEATH", "Major", "Call the flash timing and turn away or tuck into cover until it pops.", []string{flash.Actor, d.event.Actor},
				map[string]any{"flash_tick": flash.Tick, "flash_duration": flash.Duration, "self_flash": flash.Actor == a.target}})
		}
		return
	}
}

func (a *analysis) moving_inaccuracy(d incident) {
	history := a.events(max(d.start, d.event.Tick-a.ticks(3.5)), d.event.Tick)
	for i := len(history) - 1; i >= 0; i-- {
		shot := history[i]
		speed, rifle := max_speed[shot.Weapon]
		if shot.Actor != a.target || shot.Kind != "weapon_fire" || !rifle {
			continue
		}
		frame, ok := a.before(shot.Tick)
		if !ok {
			continue
		}
		player, ok := frame.Player(a.target)
		enemy, enemy_ok := frame.Player(d.enemy.ID)
		if !ok || !enemy_ok || !enemy.Alive {
			continue
		}
		fatal_duel := aiming(player, enemy, 14)
		for _, hit := range a.events(shot.Tick, min(shot.Tick+a.ticks(.15), d.event.Tick)) {
			fatal_duel = fatal_duel || (hit.Kind == "player_hurt" && hit.Actor == a.target && hit.Target == d.enemy.ID)
		}
		limit := speed[0] * .34
		if player.Scoped {
			limit = speed[1] * .34
		}
		if fatal_duel && player.Velocity.Speed() > limit {
			a.add(d.event.Tick, candidate{"MOVING_INACCURACY", "Major", "Release the movement key and counter-strafe before firing the first accurate shot.", []string{enemy.ID},
				map[string]any{"shot_tick": shot.Tick, "speed": player.Velocity.Speed(), "threshold": limit, "weapon": shot.Weapon}})
			return
		}
	}
}

func (a *analysis) isolated(d incident) {
	for _, e := range a.events(a.round.LiveTick, d.event.Tick) {
		if e.Kind == "player_death" && e.Tick < d.event.Tick {
			return
		}
	}
	nearest, alive_team, alive_enemy := math.Inf(1), 0, 0
	for _, p := range d.frame.Players {
		if !p.Alive {
			continue
		}
		if p.Team == d.player.Team {
			alive_team++
			if p.ID != a.target {
				nearest = min(nearest, p.Position.Distance(d.player.Position))
			}
		} else if p.Team == d.enemy.Team {
			alive_enemy++
		}
	}
	if alive_team != 5 || alive_enemy != 5 || nearest <= 1800 {
		return
	}
	start, ok := a.before(max(a.round.LiveTick+1, d.event.Tick-a.ticks(6)))
	if !ok {
		return
	}
	prior, ok := start.Player(a.target)
	enemy, enemy_ok := start.Player(d.enemy.ID)
	if !ok || !enemy_ok || prior.Position.Distance(d.player.Position) < 160 ||
		prior.Position.Distance(enemy.Position)-d.player.Position.Distance(enemy.Position) < 120 {
		return
	}
	for _, e := range a.events(d.start, d.event.Tick) {
		if e.Kind == "player_hurt" && e.ActorTeam == d.player.Team && e.TargetTeam == d.enemy.Team && e.Damage >= 50 {
			return
		}
	}
	a.add(d.event.Tick, candidate{"ISOLATED_DEATH", "Critical", "Wait for a teammate to reach trade distance before advancing into the opening duel.", []string{d.enemy.ID},
		map[string]any{"nearest_teammate_distance": nearest, "alive_before": alive_team, "advance_distance": prior.Position.Distance(d.player.Position)}})
}

func (a *analysis) bad_reload(d incident) {
	history := a.events(max(d.start, d.event.Tick-a.ticks(5)), d.event.Tick)
	for i := len(history) - 1; i >= 0; i-- {
		e := history[i]
		if e.Actor != a.target || e.Kind != "weapon_reload" || e.Weapon == "" || e.Weapon != d.player.Weapon {
			continue
		}
		frame, ok := a.before(e.Tick)
		if !ok {
			continue
		}
		player, ok := frame.Player(a.target)
		if !ok {
			continue
		}
		estimate := reload_seconds[e.Weapon]
		active := d.player.Reloading
		if !active {
			seen_reload := false
			for _, sample := range a.frames(e.Tick, d.event.Tick-1) {
				p, ok := sample.Player(a.target)
				if ok && p.Reloading {
					seen_reload = true
					break
				}
			}
			if seen_reload || estimate == 0 || d.event.Tick-e.Tick >= a.ticks(estimate) {
				return
			}
		}
		for _, reply := range a.events(e.Tick+1, d.event.Tick) {
			if reply.Kind == "weapon_fire" && reply.Actor == a.target {
				return
			}
		}
		enemy, ok := frame.Player(d.enemy.ID)
		if !ok || !enemy.Alive {
			return
		}
		distance := player.Position.Distance(enemy.Position)
		if distance >= 1000 && !a.visible(frame, player, enemy) {
			return
		}
		a.add(d.event.Tick, candidate{"BAD_RELOAD_TIMING", "Major", "Move behind solid cover or switch to your sidearm until the nearby opponent is dealt with.", []string{enemy.ID},
			map[string]any{"reload_tick": e.Tick, "enemy_distance": distance, "verified_reloading": active}})
		return
	}
}

func (a *analysis) exposure(d incident, start int) (model.Frame, model.PlayerState, model.PlayerState, bool) {
	if !a.visible(d.frame, d.player, d.enemy) {
		return model.Frame{}, model.PlayerState{}, model.PlayerState{}, false
	}
	history := a.frames(max(start, d.start), d.frame.Tick)
	for i := len(history) - 2; i >= 0; i-- {
		frame := history[i]
		player, ok := frame.Player(a.target)
		enemy, enemy_ok := frame.Player(d.enemy.ID)
		if !ok || !enemy_ok || !player.Alive || !enemy.Alive {
			break
		}
		if !a.visible(frame, player, enemy) {
			return frame, player, enemy, true
		}
	}
	return model.Frame{}, model.PlayerState{}, model.PlayerState{}, false
}

func (a *analysis) dry_peek(d incident) {
	switch d.event.Weapon {
	case "weapon_awp":
	case "weapon_ssg08", "weapon_scar20", "weapon_g3sg1":
		if !d.enemy.Scoped {
			return
		}
	default:
		return
	}
	cover, player, enemy, ok := a.exposure(d, d.event.Tick-a.ticks(1.25))
	if !ok || a.geometry.Clear(player.Eye(), enemy.Eye()) || player.Position.Distance(d.player.Position) < 20 ||
		enemy.Position.Distance(d.enemy.Position) > 128 || a.utility_support(d.event.Tick-a.ticks(5), d.event.Tick, d.player, d.enemy) {
		return
	}
	a.add(d.event.Tick, candidate{"DRY_PEEK_AWP", "Critical", "Smoke the sniper line or swing behind a coordinated flash. Change the angle if utility is unavailable.", []string{enemy.ID},
		map[string]any{"cover_tick": cover.Tick, "sniper": d.event.Weapon, "utility_window_seconds": 5}})
}

func (a *analysis) repeek(d incident) {
	cover, player, enemy, ok := a.exposure(d, d.event.Tick-a.ticks(4))
	if !ok || a.geometry.Clear(player.Eye(), enemy.Eye()) {
		return
	}
	start, end := d.event.Tick-a.ticks(4), min(cover.Tick-1, d.event.Tick-a.ticks(1.5))
	for _, sample := range a.frames(start, end) {
		previous, ok := sample.Player(a.target)
		opponent, enemy_ok := sample.Player(d.enemy.ID)
		if !ok || !enemy_ok || !aiming(previous, opponent, 24) || !a.visible(sample, previous, opponent) {
			continue
		}
		if previous.Position.Distance(d.player.Position) > 96 || opponent.Position.Distance(d.enemy.Position) > 128 ||
			a.utility_support(sample.Tick, d.event.Tick, d.player, d.enemy) {
			continue
		}
		a.add(d.event.Tick, candidate{"GREEDY_REPEEK", "Major", "Reset after the first contact. Ask for a flash, change elevation or rotate to a different angle before showing again.", []string{opponent.ID},
			map[string]any{"first_contact_tick": sample.Tick, "cover_tick": cover.Tick, "seconds_between": float64(d.event.Tick-sample.Tick) / a.rate, "repeek_offset_units": math.Round(previous.Position.Distance(d.player.Position)), "angle_change_degrees": math.Round(separation(d.enemy.Eye(), previous.Eye(), d.player.Eye()))}})
		return
	}
}

func (a *analysis) post_plant(d incident) {
	planted := a.round.PlantTick != nil && d.event.Tick > *a.round.PlantTick
	time_left := a.round.Duration - float64(d.event.Tick-a.round.LiveTick)/a.rate
	feedback := "Hold a protected crossfire and make the retake team spend time. Swing together when you hear the defuse."
	if d.player.Team == 2 && planted {
		time_left = a.round.BombSeconds - float64(d.event.Tick-*a.round.PlantTick)/a.rate
		for _, e := range a.events(*a.round.PlantTick, d.event.Tick) {
			switch e.Kind {
			case "bomb_defuse_begin", "bomb_defused", "bomb_exploded":
				return
			}
		}
	} else if d.player.Team == 3 && !planted && time_left <= 20 {
		history := a.events(a.round.LiveTick, d.event.Tick)
		bomb_down := false
		for i := len(history) - 1; i >= 0; i-- {
			e := history[i]
			if e.Kind == "bomb_pickup" {
				break
			}
			if e.Kind == "bomb_dropped" {
				bomb_down = e.Position != nil && e.Position.Distance(d.player.Position) <= 900
				break
			}
		}
		if !bomb_down {
			return
		}
		feedback = "Guard the dropped bomb from cover. With the clock running down, make the attackers expose themselves to recover it."
	} else {
		return
	}
	if time_left <= 0 {
		return
	}
	cover, player, enemy, ok := a.exposure(d, d.event.Tick-a.ticks(1.75))
	if !ok || a.geometry.Clear(player.Eye(), enemy.Eye()) || player.Position.Distance(d.player.Position) < 25 ||
		enemy.Position.Distance(d.enemy.Position) > 128 {
		return
	}
	a.add(d.event.Tick, candidate{"POST_PLANT_THROW", "Major", feedback, []string{enemy.ID},
		map[string]any{"cover_tick": cover.Tick, "seconds_left": time_left, "bomb_planted": planted}})
}

func (a *analysis) force_buy() {
	frames := a.frames(a.round.LiveTick, a.round.LiveTick+a.ticks(.25))
	if len(frames) == 0 {
		return
	}
	frame := frames[0]
	player, ok := frame.Player(a.target)
	if !ok || player.Team == a.round.Winner || player.Team < 2 || player.Money != 0 || player.Spent == 0 {
		return
	}
	savers, total, cash := []string{}, 1, player.Money
	for _, mate := range frame.Players {
		if mate.Team != player.Team || mate.ID == player.ID {
			continue
		}
		total++
		cash += mate.Money
		if mate.EquipmentValue < 2000 && mate.Spent < 1200 {
			savers = append(savers, mate.ID)
		}
	}
	if len(savers) < 3 || float64(cash)/float64(total) >= 2000 {
		return
	}
	a.add(frame.Tick, candidate{"FORCE_BUY_DESYNC", "Minor", "Call the buy before freeze time ends and save enough to match your teammates' next rifle round.", savers,
		map[string]any{"spent": player.Spent, "saving_teammates": len(savers), "team_average_money": float64(cash) / float64(total)}})
}
