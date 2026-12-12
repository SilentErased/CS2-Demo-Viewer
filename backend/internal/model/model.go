package model

import "math"

type Vec struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	Z float64 `json:"z"`
}

func (a Vec) Add(b Vec) Vec          { return Vec{a.X + b.X, a.Y + b.Y, a.Z + b.Z} }
func (a Vec) Sub(b Vec) Vec          { return Vec{a.X - b.X, a.Y - b.Y, a.Z - b.Z} }
func (a Vec) Scale(n float64) Vec    { return Vec{a.X * n, a.Y * n, a.Z * n} }
func (a Vec) Dot(b Vec) float64      { return a.X*b.X + a.Y*b.Y + a.Z*b.Z }
func (a Vec) Cross(b Vec) Vec        { return Vec{a.Y*b.Z - a.Z*b.Y, a.Z*b.X - a.X*b.Z, a.X*b.Y - a.Y*b.X} }
func (a Vec) Length() float64        { return math.Sqrt(a.Dot(a)) }
func (a Vec) Distance(b Vec) float64 { return a.Sub(b).Length() }
func (a Vec) Speed() float64         { return math.Hypot(a.X, a.Y) }

type Player struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type PlayerState struct {
	ID             string   `json:"id"`
	Callout        string   `json:"callout,omitempty"`
	Team           int      `json:"team"`
	Color          string   `json:"color,omitempty"`
	Alive          bool     `json:"alive"`
	Position       Vec      `json:"position"`
	Velocity       Vec      `json:"velocity"`
	Pitch          float64  `json:"pitch"`
	Yaw            float64  `json:"yaw"`
	EyeHeight      float64  `json:"eye_height"`
	Weapon         string   `json:"weapon"`
	Health         int      `json:"health"`
	Armor          int      `json:"armor"`
	FlashRemaining float64  `json:"flash_remaining"`
	InSmoke        bool     `json:"in_smoke"`
	Money          int      `json:"money"`
	Spent          int      `json:"spent"`
	EquipmentValue int      `json:"equipment_value"`
	Utility        int      `json:"utility"`
	Scoped         bool     `json:"scoped"`
	Reloading      bool     `json:"reloading"`
	Airborne       bool     `json:"airborne,omitempty"`
	Walking        bool     `json:"walking,omitempty"`
	Defusing       bool     `json:"defusing,omitempty"`
	Helmet         bool     `json:"helmet,omitempty"`
	Kit            bool     `json:"kit,omitempty"`
	Zoom           int      `json:"zoom,omitempty"`
	Ammo           *int     `json:"ammo,omitempty"`
	Inventory      []string `json:"inventory,omitempty"`
}

func (p PlayerState) Eye() Vec { return p.Position.Add(Vec{Z: p.EyeHeight}) }

func (p PlayerState) Aim() Vec {
	yaw, pitch := p.Yaw*math.Pi/180, p.Pitch*math.Pi/180
	return Vec{math.Cos(pitch) * math.Cos(yaw), math.Cos(pitch) * math.Sin(yaw), -math.Sin(pitch)}
}

type Smoke struct {
	ID       int `json:"id"`
	Position Vec `json:"position"`
}

type Frame struct {
	Tick    int           `json:"tick"`
	Players []PlayerState `json:"players"`
	Smokes  []Smoke       `json:"smokes,omitempty"`
}

func (f Frame) Player(id string) (PlayerState, bool) {
	for _, p := range f.Players {
		if p.ID == id {
			return p, true
		}
	}
	return PlayerState{}, false
}

type Event struct {
	Tick          int     `json:"tick"`
	Kind          string  `json:"kind"`
	Callout       string  `json:"callout,omitempty"`
	Actor         string  `json:"actor,omitempty"`
	ActorTeam     int     `json:"actor_team,omitempty"`
	Target        string  `json:"target,omitempty"`
	TargetTeam    int     `json:"target_team,omitempty"`
	Weapon        string  `json:"weapon,omitempty"`
	Position      *Vec    `json:"position,omitempty"`
	Damage        int     `json:"damage,omitempty"`
	Duration      float64 `json:"duration,omitempty"`
	Radius        int     `json:"radius,omitempty"`
	ThroughSmoke  bool    `json:"through_smoke,omitempty"`
	EntityID      int     `json:"entity_id,omitempty"`
	Health        *int    `json:"health,omitempty"`
	HitGroup      int     `json:"hit_group,omitempty"`
	Assister      string  `json:"assister,omitempty"`
	Headshot      bool    `json:"headshot,omitempty"`
	Penetrated    int     `json:"penetrated,omitempty"`
	NoScope       bool    `json:"noscope,omitempty"`
	AttackerBlind bool    `json:"attacker_blind,omitempty"`
	FlashAssist   bool    `json:"flash_assist,omitempty"`
	Text          string  `json:"text,omitempty"`
	Reason        string  `json:"reason,omitempty"`
}

type Round struct {
	Number      int     `json:"number"`
	StartTick   int     `json:"start_tick"`
	PostEndTick int     `json:"post_end_tick,omitempty"`
	LiveTick    int     `json:"live_tick"`
	EndTick     int     `json:"end_tick"`
	PlantTick   *int    `json:"plant_tick,omitempty"`
	Winner      int     `json:"winner"`
	Duration    float64 `json:"duration"`
	BombSeconds float64 `json:"bomb_seconds"`
}

type GrenadePoint struct {
	Tick     int `json:"tick"`
	Position Vec `json:"position"`
}

type GrenadePath struct {
	ID        int            `json:"id"`
	Kind      string         `json:"kind"`
	Thrower   string         `json:"thrower"`
	StartTick int            `json:"start_tick"`
	EndTick   int            `json:"end_tick"`
	Points    []GrenadePoint `json:"points"`
	Dense     bool           `json:"dense,omitempty"`
	Bounces   []int          `json:"bounces,omitempty"`
}

type VoicePacket struct {
	Tick   int    `json:"tick"`
	Player string `json:"player"`
	Team   int    `json:"team,omitempty"`
	Opus   []byte `json:"opus"`
}

type RoundData struct {
	Round
	Frames   []Frame       `json:"frames"`
	Events   []Event       `json:"events"`
	Grenades []GrenadePath `json:"grenades,omitempty"`
	Voice    []VoicePacket `json:"voice,omitempty"`
}

type Match struct {
	ID                 string       `json:"id"`
	Map                string       `json:"map"`
	Tickrate           float64      `json:"tickrate"`
	VoiceIndexed       bool         `json:"voice_indexed,omitempty"`
	Result             *MatchResult `json:"result,omitempty"`
	PlayerColorVersion int          `json:"player_color_version,omitempty"`
	Players            []Player     `json:"players"`
	Rounds             []Round      `json:"rounds"`
}

type Mistake struct {
	ID         string         `json:"id"`
	Code       string         `json:"code"`
	Severity   string         `json:"severity"`
	Feedback   string         `json:"feedback"`
	PlayerID   string         `json:"player_id"`
	RelatedIDs []string       `json:"related_ids"`
	Round      int            `json:"round"`
	Tick       int            `json:"tick"`
	ReviewTick int            `json:"review_tick"`
	Seconds    float64        `json:"seconds"`
	Evidence   map[string]any `json:"evidence"`
}

const SmokeRadius = 144
