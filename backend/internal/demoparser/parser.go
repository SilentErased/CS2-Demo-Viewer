package demoparser

import (
	"fmt"
	"io"
	"math"
	"slices"
	"strconv"
	"strings"

	"cs2viewer.local/companion/internal/model"
	"github.com/golang/geo/r3"
	demo "github.com/markus-wa/demoinfocs-golang/v4/pkg/demoinfocs"
	"github.com/markus-wa/demoinfocs-golang/v4/pkg/demoinfocs/common"
	"github.com/markus-wa/demoinfocs-golang/v4/pkg/demoinfocs/events"
	"github.com/markus-wa/demoinfocs-golang/v4/pkg/demoinfocs/msgs2"
)

var weapon_names = map[common.EquipmentType]string{
	common.EqAK47: "ak47", common.EqM4A4: "m4a1", common.EqM4A1: "m4a1_silencer",
	common.EqGalil: "galilar", common.EqFamas: "famas", common.EqSG553: "sg556", common.EqAUG: "aug",
	common.EqSSG08: "ssg08", common.EqAWP: "awp", common.EqScar20: "scar20", common.EqG3SG1: "g3sg1",
	common.EqFlash: "flashbang", common.EqSmoke: "smokegrenade", common.EqHE: "hegrenade",
	common.EqMolotov: "molotov", common.EqIncendiary: "incgrenade", common.EqDecoy: "decoy",
	common.EqP2000: "hkp2000", common.EqGlock: "glock", common.EqP250: "p250", common.EqDeagle: "deagle",
	common.EqFiveSeven: "fiveseven", common.EqDualBerettas: "elite", common.EqTec9: "tec9",
	common.EqCZ: "cz75a", common.EqUSP: "usp_silencer", common.EqRevolver: "revolver",
	common.EqMP7: "mp7", common.EqMP9: "mp9", common.EqBizon: "bizon", common.EqMac10: "mac10",
	common.EqUMP: "ump45", common.EqP90: "p90", common.EqMP5: "mp5sd", common.EqBomb: "c4",
	common.EqSawedOff: "sawedoff", common.EqNova: "nova", common.EqMag7: "mag7", common.EqXM1014: "xm1014",
	common.EqM249: "m249", common.EqNegev: "negev", common.EqZeus: "taser", common.EqKnife: "knife",
}

func weapon_type(weapon common.EquipmentType) string {
	if name := weapon_names[weapon]; name != "" {
		return "weapon_" + name
	}
	if name := weapon.String(); name != "" {
		return strings.ReplaceAll(strings.ToLower(name), " ", "_")
	}
	return ""
}

func weapon_name(weapon *common.Equipment) string {
	if weapon == nil {
		return ""
	}
	return weapon_type(weapon.Type)
}

func vec(v r3.Vector) model.Vec { return model.Vec{X: v.X, Y: v.Y, Z: v.Z} }

func player_id(p *common.Player) string {
	if p == nil {
		return ""
	}
	if p.SteamID64 == 0 {
		return "bot_" + strconv.Itoa(p.UserID)
	}
	return strconv.FormatUint(p.SteamID64, 10)
}

func player_team(p *common.Player) int {
	if p == nil {
		return 0
	}
	return int(p.Team)
}

func event(kind string, actor, target *common.Player, weapon *common.Equipment) model.Event {
	return model.Event{Kind: kind, Actor: player_id(actor), ActorTeam: player_team(actor),
		Target: player_id(target), TargetTeam: player_team(target), Weapon: weapon_name(weapon)}
}

func cs2_player_color(index int) string {
	colors := [...]string{"blue", "green", "yellow", "orange", "purple"}
	if index < 0 || index >= len(colors) {
		return ""
	}
	return colors[index]
}

func capture(p *common.Player, smokes []model.Smoke) model.PlayerState {
	active := p.ActiveWeapon()
	utility := 0
	weapons := p.Weapons()
	inventory := make([]string, 0, len(weapons))
	for _, weapon := range weapons {
		if weapon == nil {
			continue
		}
		if name := weapon_name(weapon); name != "" {
			inventory = append(inventory, name)
		}
		if weapon.Class() == common.EqClassGrenade {
			utility += max(1, weapon.AmmoInMagazine()+weapon.AmmoReserve())
		}
	}
	slices.Sort(inventory)
	position := vec(p.Position())
	alive := p.IsAlive()
	if !alive {
		position = vec(p.LastAlivePosition)
	}
	eye_height := 64.0
	defusing := false
	if pawn := p.PlayerPawnEntity(); pawn != nil {
		if amount, ok := pawn.PropertyValue("m_pMovementServices.m_flDuckAmount"); ok && amount.Any != nil {
			eye_height -= 18 * min(1, max(0, float64(amount.Float())))
		}
		if value, ok := pawn.PropertyValue("m_bIsDefusing"); ok && value.Any != nil {
			defusing = value.BoolVal()
		}
	}
	reloading := false
	zoom := 0
	var ammo *int
	if active != nil && active.Entity != nil {
		if value, ok := active.Entity.PropertyValue("m_bInReload"); ok && value.Any != nil {
			reloading = value.BoolVal()
		}
		if active.Class() != common.EqClassGrenade && active.Class() != common.EqClassEquipment {
			if value := active.AmmoInMagazine(); value >= 0 && value < 255 {
				ammo = &value
			}
		}
		if p.IsScoped() {
			zoom = min(2, max(1, int(active.ZoomLevel())))
		}
	}
	color := ""
	if property, ok := p.Entity.PropertyValue("m_iCompTeammateColor"); ok && property.Any != nil {
		color = cs2_player_color(property.Int())
	}
	in_smoke := slices.ContainsFunc(smokes, func(smoke model.Smoke) bool {
		return position.Add(model.Vec{Z: eye_height}).Distance(smoke.Position) < model.SmokeRadius
	})
	return model.PlayerState{ID: player_id(p), Callout: p.LastPlaceName(), Team: int(p.Team), Color: color, Alive: alive,
		Position: position, Pitch: float64(p.ViewDirectionY()), Yaw: float64(p.ViewDirectionX()),
		EyeHeight: eye_height, Weapon: weapon_name(active), Health: p.Health(), Armor: p.Armor(),
		FlashRemaining: p.FlashDurationTimeRemaining().Seconds(), InSmoke: in_smoke, Money: p.Money(),
		Spent: p.MoneySpentThisRound(), EquipmentValue: p.EquipmentValueCurrent(), Utility: utility,
		Scoped: p.IsScoped(), Reloading: reloading, Airborne: alive && p.IsAirborne(),
		Walking: alive && p.IsWalking(), Defusing: defusing, Helmet: p.HasHelmet(),
		Kit: p.HasDefuseKit(), Zoom: zoom, Ammo: ammo, Inventory: inventory}
}

func Parse(input io.Reader, id string, save_round func(model.RoundData) error) (model.Match, error) {
	p := demo.NewParser(input)
	defer p.Close()
	header, err := p.ParseHeader()
	if err != nil {
		return model.Match{}, fmt.Errorf("read demo header: %w", err)
	}
	if header.Filestamp != "PBDEMS2" {
		return model.Match{}, fmt.Errorf("the file is not a CS2 Source 2 demo")
	}

	match := model.Match{ID: id, Map: header.MapName, VoiceIndexed: true, PlayerColorVersion: 2}
	players := map[string]string{}
	smokes := map[int]model.Smoke{}
	grenade_starts := map[int]int{}
	flight_samples := map[int][]model.GrenadePoint{}
	flight_bounces := map[int][]int{}
	var result model.ResultTracker
	var current *model.RoundData
	var write_error error
	voice_size := 0
	tick := func() int { return p.GameState().IngameTick() }
	start_round := func(limit int) {
		n := len(match.Rounds) + 1
		if limit <= 0 {
			limit = 115
			if value, err := p.GameState().Rules().RoundTime(); err == nil && value.Seconds() > 0 {
				limit = int(value.Seconds())
			}
		}
		bomb := 40.0
		if value, err := p.GameState().Rules().BombTime(); err == nil && value.Seconds() > 0 {
			bomb = value.Seconds()
		}
		current = &model.RoundData{Round: model.Round{Number: n, StartTick: tick(), LiveTick: -1, Duration: float64(limit), BombSeconds: bomb},
			Frames: []model.Frame{}, Events: []model.Event{}}
		voice_size = 0
		clear(smokes)
		clear(grenade_starts)
		clear(flight_samples)
		clear(flight_bounces)
	}
	finish_round := func() {
		if current == nil {
			return
		}
		defer func() { current = nil }()
		if len(current.Frames) < 2 || current.LiveTick < 0 || write_error != nil {
			return
		}
		if current.EndTick == 0 {
			current.EndTick = current.Frames[len(current.Frames)-1].Tick
		}
		current.PostEndTick = max(current.EndTick, current.Frames[len(current.Frames)-1].Tick)
		slices.SortStableFunc(current.Voice, func(a, b model.VoicePacket) int { return a.Tick - b.Tick })
		slices.SortStableFunc(current.Events, func(a, b model.Event) int { return a.Tick - b.Tick })
		if err := save_round(*current); err != nil {
			write_error = err
			return
		}
		result.Add(*current)
		match.Rounds = append(match.Rounds, current.Round)
	}
	record := func(e model.Event) {
		if current == nil {
			return
		}
		e.Tick = tick()
		current.Events = append(current.Events, e)
	}
	p.RegisterNetMessageHandler(func(message *msgs2.CSVCMsg_VoiceData) {
		if current == nil || message.GetCaster() {
			return
		}
		packets := voice_packets(message.GetAudio())
		if len(packets) == 0 {
			return
		}
		xuid := message.GetXuid()
		if xuid == 0 {
			xuid = steam_voice_id(message.GetAudio())
		}
		var speaker *common.Player
		participants := p.GameState().Participants()
		for _, player := range participants.Connected() {
			switch {
			case xuid != 0 && player.SteamID64 == xuid,
				xuid == 0 && message.GetEntity() > 0 && player.Entity != nil && player.Entity.ID() == int(message.GetEntity()):
				speaker = player
			}
		}
		if speaker == nil && xuid == 0 && message.GetEntity() > 0 {
			speaker = participants.FindByPawnHandle(uint64(message.GetEntity()))
		}
		id := player_id(speaker)
		if id == "" && xuid != 0 {
			id = strconv.FormatUint(xuid, 10)
		}
		if id == "" {
			return
		}
		at := tick()
		if source := int(message.GetTick()); source >= current.StartTick && abs_tick(source-at) <= int(p.TickRate()*2) {
			at = source
		}
		for _, packet := range packets {
			if voice_size+len(packet) > 16<<20 {
				break
			}
			current.Voice = append(current.Voice, model.VoicePacket{Tick: at, Player: id, Team: player_team(speaker), Opus: packet})
			voice_size += len(packet)
		}
	})
	p.RegisterEventHandler(func(e events.RoundStart) {
		if p.GameState().IsWarmupPeriod() {
			return
		}
		if current != nil && current.StartTick == tick() {
			return
		}
		if current != nil && current.Winner == 0 {
			current = nil
		}
		finish_round()
		start_round(e.TimeLimit)
	})
	p.RegisterEventHandler(func(events.RoundFreezetimeEnd) {
		if p.GameState().IsWarmupPeriod() {
			return
		}
		if current == nil {
			start_round(0)
		}
		current.LiveTick = tick()
	})
	p.RegisterEventHandler(func(e events.RoundEnd) {
		if current == nil || p.GameState().IsWarmupPeriod() || (e.Winner != common.TeamTerrorists && e.Winner != common.TeamCounterTerrorists) {
			return
		}
		current.EndTick = tick()
		current.Winner = int(e.Winner)
		echo := model.Event{Kind: "round_end", ActorTeam: int(e.Winner), Reason: e.Message}
		record(echo)
	})
	p.RegisterEventHandler(func(e events.Kill) {
		ev := event("player_death", e.Killer, e.Victim, e.Weapon)
		ev.ThroughSmoke = e.ThroughSmoke
		ev.Headshot, ev.Penetrated, ev.Assister = e.IsHeadshot, e.PenetratedObjects, player_id(e.Assister)
		ev.NoScope, ev.AttackerBlind, ev.FlashAssist = e.NoScope, e.AttackerBlind, e.AssistedFlash
		if e.Victim != nil {
			position := vec(e.Victim.LastAlivePosition)
			ev.Position = &position
		}
		record(ev)
	})
	p.RegisterEventHandler(func(e events.PlayerHurt) {
		ev := event("player_hurt", e.Attacker, e.Player, e.Weapon)
		ev.Damage, ev.Health, ev.HitGroup = e.HealthDamageTaken, &e.Health, int(e.HitGroup)
		record(ev)
	})
	p.RegisterEventHandler(func(e events.WeaponFire) { record(event("weapon_fire", e.Shooter, nil, e.Weapon)) })
	p.RegisterEventHandler(func(e events.WeaponReload) {
		if e.Player != nil {
			record(event("weapon_reload", e.Player, nil, e.Player.ActiveWeapon()))
		}
	})
	p.RegisterEventHandler(func(e events.Footstep) { record(event("footstep", e.Player, nil, nil)) })
	p.RegisterEventHandler(func(e events.PlayerSound) {
		ev := event("player_sound", e.Player, nil, nil)
		ev.Radius, ev.Duration = e.Radius, e.Duration.Seconds()
		record(ev)
	})
	grenade_kinds := map[common.EquipmentType]string{
		common.EqSmoke: "smoke", common.EqFlash: "flash", common.EqHE: "he",
		common.EqMolotov: "molotov", common.EqIncendiary: "incendiary", common.EqDecoy: "decoy",
	}
	capture_flight := func(projectile *common.GrenadeProjectile) {
		if projectile == nil || projectile.Entity == nil {
			return
		}
		id := projectile.Entity.ID()
		if _, ok := grenade_starts[id]; !ok {
			return
		}
		point := model.GrenadePoint{Tick: tick(), Position: vec(projectile.Position())}
		list := flight_samples[id]
		if len(list) != 0 && list[len(list)-1].Tick == point.Tick {
			list[len(list)-1] = point
			return
		}
		flight_samples[id] = append(list, point)
	}
	save_trajectory := func(projectile *common.GrenadeProjectile) {
		if current == nil || projectile == nil || projectile.Entity == nil || projectile.WeaponInstance == nil {
			return
		}
		entity := projectile.Entity.ID()
		start, ok := grenade_starts[entity]
		if !ok {
			return
		}
		delete(grenade_starts, entity)
		recorded := flight_samples[entity]
		bounces := flight_bounces[entity]
		delete(flight_samples, entity)
		delete(flight_bounces, entity)
		kind := grenade_kinds[projectile.WeaponInstance.Type]
		end := tick()
		if kind == "" || end <= start {
			return
		}
		path := model.GrenadePath{ID: entity, Kind: kind, Thrower: player_id(projectile.Thrower), StartTick: start, EndTick: end}
		for _, point := range projectile.Trajectory2 {
			at := int(math.Round(point.Time.Seconds() * p.TickRate()))
			if at < start || at > end {
				continue
			}
			value := model.GrenadePoint{Tick: at, Position: vec(point.Position)}
			if n := len(path.Points); n > 0 && path.Points[n-1].Tick == at {
				path.Points[n-1] = value
			} else {
				path.Points = append(path.Points, value)
			}
		}
		if len(recorded) > len(path.Points) {
			path.Points = recorded
			path.Dense = true
		}
		path.Bounces = bounces
		if len(path.Points) > 1 {
			current.Grenades = append(current.Grenades, path)
		}
	}
	projectile_event := func(kind string, e events.GrenadeEvent) {
		ev := event(kind, e.Thrower, nil, e.Grenade)
		position := vec(e.Position)
		ev.EntityID, ev.Position = e.GrenadeEntityID, &position
		if ev.Weapon == "" {
			ev.Weapon = weapon_type(e.GrenadeType)
		}
		record(ev)
	}
	p.RegisterEventHandler(func(e events.GrenadeProjectileThrow) {
		if current == nil || e.Projectile == nil || e.Projectile.Entity == nil {
			return
		}
		ev := event("utility_throw", e.Projectile.Thrower, nil, e.Projectile.WeaponInstance)
		if e.Projectile.Thrower != nil {
			ev.Callout = e.Projectile.Thrower.LastPlaceName()
		}
		position := vec(e.Projectile.Position())
		ev.EntityID, ev.Position = e.Projectile.Entity.ID(), &position
		grenade_starts[ev.EntityID] = tick()
		capture_flight(e.Projectile)
		record(ev)
	})
	p.RegisterEventHandler(func(e events.GrenadeProjectileBounce) {
		if e.Projectile == nil || e.Projectile.Entity == nil {
			return
		}
		id := e.Projectile.Entity.ID()
		if _, exists := grenade_starts[id]; !exists {
			return
		}
		flight_bounces[id] = append(flight_bounces[id], tick())
		capture_flight(e.Projectile)
	})
	p.RegisterEventHandler(func(e events.GrenadeProjectileDestroy) { save_trajectory(e.Projectile) })
	p.RegisterEventHandler(func(e events.SmokeStart) {
		if current == nil {
			return
		}
		smokes[e.GrenadeEntityID] = model.Smoke{ID: e.GrenadeEntityID, Position: vec(e.Position)}
		save_trajectory(e.Projectile)
		projectile_event("smoke_start", e.GrenadeEvent)
	})
	p.RegisterEventHandler(func(e events.SmokeExpired) {
		delete(smokes, e.GrenadeEntityID)
		projectile_event("smoke_end", e.GrenadeEvent)
	})
	p.RegisterEventHandler(func(e events.FlashExplode) { projectile_event("flash_explode", e.GrenadeEvent) })
	p.RegisterEventHandler(func(e events.HeExplode) { projectile_event("he_explode", e.GrenadeEvent) })
	p.RegisterEventHandler(func(e events.DecoyStart) {
		save_trajectory(e.Projectile)
		projectile_event("decoy_start", e.GrenadeEvent)
	})
	p.RegisterEventHandler(func(e events.DecoyExpired) { projectile_event("decoy_end", e.GrenadeEvent) })
	inferno_event := func(kind string, fire *common.Inferno) {
		if fire == nil || fire.Entity == nil {
			return
		}
		ev := event(kind, fire.Thrower(), nil, nil)
		position := vec(fire.Entity.Position())
		ev.EntityID, ev.Position = fire.Entity.ID(), &position
		record(ev)
	}
	p.RegisterEventHandler(func(e events.InfernoStart) {
		save_trajectory(e.Projectile)
		inferno_event("inferno_start", e.Inferno)
	})
	p.RegisterEventHandler(func(e events.InfernoExpired) { inferno_event("inferno_end", e.Inferno) })
	p.RegisterEventHandler(func(e events.ChatMessage) {
		ev := event("chat", e.Sender, nil, nil)
		ev.Text = e.Text
		record(ev)
	})
	p.RegisterEventHandler(func(e events.PlayerFlashed) {
		if e.Player == nil {
			return
		}
		ev := event("player_flashed", e.Attacker, e.Player, nil)
		ev.Duration = e.FlashDuration().Seconds()
		record(ev)
	})
	p.RegisterEventHandler(func(e events.BombPlanted) {
		if current == nil {
			return
		}
		at := tick()
		current.PlantTick = &at
		ev := event("bomb_planted", e.Player, nil, nil)
		if bomb := p.GameState().Bomb(); bomb != nil {
			position := vec(bomb.Position())
			ev.Position = &position
		}
		record(ev)
	})
	p.RegisterEventHandler(func(e events.BombDefuseStart) { record(event("bomb_defuse_begin", e.Player, nil, nil)) })
	p.RegisterEventHandler(func(e events.BombDefuseAborted) { record(event("bomb_defuse_aborted", e.Player, nil, nil)) })
	p.RegisterEventHandler(func(e events.BombDropped) {
		ev := event("bomb_dropped", e.Player, nil, nil)
		if bomb := p.GameState().Bomb(); bomb != nil {
			position := vec(bomb.Position())
			ev.Position = &position
		}
		record(ev)
	})
	p.RegisterEventHandler(func(e events.BombPickup) { record(event("bomb_pickup", e.Player, nil, nil)) })
	p.RegisterEventHandler(func(e events.BombDefused) { record(event("bomb_defused", e.Player, nil, nil)) })
	p.RegisterEventHandler(func(e events.BombExplode) { record(event("bomb_exploded", e.Player, nil, nil)) })
	p.RegisterEventHandler(func(events.FrameDone) {
		state := p.GameState()
		if state.IsWarmupPeriod() {
			current = nil
			return
		}
		if current == nil && state.IsMatchStarted() {
			start_round(0)
		}
		if current == nil {
			return
		}
		if current.LiveTick < 0 && !state.IsFreezetimePeriod() {
			current.LiveTick = tick()
		}
		if count := len(current.Frames); count > 0 && tick() < current.Frames[count-1].Tick {
			return
		}
		for _, projectile := range state.GrenadeProjectiles() {
			capture_flight(projectile)
		}
		frame := model.Frame{Tick: tick(), Players: []model.PlayerState{}}
		for _, smoke := range smokes {
			frame.Smokes = append(frame.Smokes, smoke)
		}
		slices.SortFunc(frame.Smokes, func(a, b model.Smoke) int { return a.ID - b.ID })
		for _, player := range state.Participants().Playing() {
			if player.Entity == nil || player.PlayerPawnEntity() == nil {
				continue
			}
			sample := capture(player, frame.Smokes)
			if len(current.Frames) > 0 && sample.Alive {
				previous := current.Frames[len(current.Frames)-1]
				prior, found := previous.Player(sample.ID)
				gap := frame.Tick - previous.Tick
				rate := p.TickRate()
				delta := sample.Position.Sub(prior.Position)
				if found && prior.Alive && prior.Team == sample.Team && gap > 0 && float64(gap) <= rate/4 && delta.Length() < 384 {
					sample.Velocity = delta.Scale(rate / float64(gap))
				} else if found && gap == 0 {
					sample.Velocity = prior.Velocity
				}
			}
			players[sample.ID] = player.Name
			frame.Players = append(frame.Players, sample)
		}
		slices.SortFunc(frame.Players, func(a, b model.PlayerState) int { return strings.Compare(a.ID, b.ID) })
		if count := len(current.Frames); count > 0 && tick() == current.Frames[count-1].Tick {
			current.Frames[count-1] = frame
		} else {
			current.Frames = append(current.Frames, frame)
		}
	})
	for {
		more, err := p.ParseNextFrame()
		if err != nil {
			return model.Match{}, fmt.Errorf("parse CS2 demo at tick %d: %w", tick(), err)
		}
		if write_error != nil {
			return model.Match{}, write_error
		}
		if !more {
			break
		}
	}
	finish_round()
	if write_error != nil {
		return model.Match{}, write_error
	}
	if len(match.Rounds) == 0 {
		return model.Match{}, fmt.Errorf("the demo contains no playable rounds")
	}
	match.Map = p.Header().MapName
	match.Tickrate = p.TickRate()
	if match.Tickrate <= 0 {
		return model.Match{}, fmt.Errorf("the server tickrate was unavailable")
	}
	for id, name := range players {
		match.Players = append(match.Players, model.Player{ID: id, Name: name})
	}
	slices.SortFunc(match.Players, func(a, b model.Player) int { return strings.Compare(a.ID, b.ID) })
	match.Result = result.Result()
	return match, nil
}
