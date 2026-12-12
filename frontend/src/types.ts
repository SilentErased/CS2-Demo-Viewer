export type vec = { x: number; y: number; z: number }
export type player = { id: string; name: string }
export type player_state = {
  id: string
  team: number
  color?: string
  callout?: string
  alive: boolean
  position: vec
  velocity: vec
  pitch: number
  yaw: number
  eye_height: number
  weapon: string
  health: number
  armor: number
  flash_remaining: number
  in_smoke: boolean
  money: number
  spent: number
  equipment_value: number
  utility: number
  scoped: boolean
  reloading: boolean
  airborne?: boolean
  walking?: boolean
  defusing?: boolean
  helmet?: boolean
  kit?: boolean
  zoom?: number
  ammo?: number
  inventory?: string[]
}
export type smoke = { id: number; position: vec }
export type frame = { tick: number; players: player_state[]; smokes?: smoke[] }
export type demo_event = {
  tick: number
  kind: string
  callout?: string
  actor?: string
  target?: string
  actor_team?: number
  target_team?: number
  weapon?: string
  position?: vec
  damage?: number
  duration?: number
  entity_id?: number
  health?: number
  hit_group?: number
  assister?: string
  headshot?: boolean
  penetrated?: number
  through_smoke?: boolean
  noscope?: boolean
  attacker_blind?: boolean
  flash_assist?: boolean
  text?: string
  reason?: string
}
export type round = {
  number: number
  start_tick: number
  live_tick: number
  end_tick: number
  post_end_tick?: number
  plant_tick?: number
  winner: number
  duration: number
  bomb_seconds: number
}
export type grenade_path = {
  id: number
  kind: 'smoke' | 'flash' | 'he' | 'molotov' | 'incendiary' | 'decoy'
  thrower: string
  start_tick: number
  end_tick: number
  points: { tick: number; position: vec }[]
  dense?: boolean
  bounces?: number[]
}
export type round_data = round & { frames: frame[]; events: demo_event[]; grenades?: grenade_path[]; voice?: { tick: number; player: string; team?: number; opus: string }[] }
export type match = { id: string; map: string; tickrate: number; voice_indexed?: boolean; player_color_version?: number; players: player[]; rounds: round[] }
export type mistake = {
  id: string
  code: string
  severity: 'Critical' | 'Major' | 'Minor'
  feedback: string
  player_id: string
  related_ids: string[]
  round: number
  tick: number
  review_tick: number
  seconds: number
  evidence: Record<string, string | number | boolean>
}
export type analysis = { player_id: string; collision_available: boolean; mistakes: mistake[] }
export type camera_mode = 'free' | 'pov' | 'radar'
export type import_status = {
  id: string
  state: 'receiving' | 'downloading' | 'parsing' | 'ready' | 'failed'
  error?: string
}
