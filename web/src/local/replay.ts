import { round_economy } from './economy_model'
import { recorded_color, type PlayerColor } from '../pack/player_colors'
import type { demo_event, match, player_state, round_data } from '../../../frontend/src/types'
import { FLAG, GEAR } from '../pack/types'
import type { Pack, PackEvent, PlayerTrack } from '../pack/types'

export async function local_request<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? `Request failed (HTTP ${response.status})`)
  }
  return response.json() as Promise<T>
}

function player_track(size: number): PlayerTrack {
  return {
    x: new Int16Array(size), y: new Int16Array(size), z: new Int16Array(size),
    pitch: new Int16Array(size), yaw: new Int16Array(size),
    health: new Uint8Array(size), armor: new Uint8Array(size), flags: new Uint8Array(size),
    duck: new Uint8Array(size), weapon: new Uint8Array(size), money: new Uint16Array(size),
    ammo: new Uint8Array(size).fill(GEAR.ammoNone), gear: new Uint8Array(size)
  }
}

function packed_angle(degrees: number) {
  return Math.round((((degrees % 360 + 540) % 360) - 180) * 100)
}

function position_axis(value: number) {
  return Math.max(-32768, Math.min(32767, Math.round(value)))
}

function write_player(track: PlayerTrack, index: number, player: player_state, weapon: number) {
  track.x[index] = position_axis(player.position.x)
  track.y[index] = position_axis(player.position.y)
  track.z[index] = position_axis(player.position.z)
  track.pitch[index] = packed_angle(player.pitch)
  track.yaw[index] = packed_angle(player.yaw)
  track.health[index] = player.health
  track.armor[index] = player.armor
  track.money[index] = player.money
  track.duck[index] = Math.max(0, Math.min(255, Math.round((64 - player.eye_height) / 18 * 255)))
  track.weapon[index] = weapon
  track.flags[index] =
    (player.alive ? FLAG.alive : 0) |
    (player.scoped ? FLAG.scoped : 0) |
    (player.flash_remaining > 0 ? FLAG.flashed : 0) |
    (player.airborne ? FLAG.airborne : 0) |
    (player.walking ? FLAG.walking : 0) |
    (player.defusing ? FLAG.defusing : 0) |
    (player.inventory?.includes('weapon_c4') ? FLAG.bomb : 0)
  track.gear[index] =
    (player.helmet ? GEAR.helmet : 0) |
    (player.kit ? GEAR.kit : 0) |
    ((player.zoom ?? 0) << GEAR.zoomShift)
  if (player.ammo != null && player.ammo >= 0) track.ammo[index] = Math.min(player.ammo, GEAR.ammoNone - 1)
}

const event_kinds: Record<string, string> = {
  smoke_start: 'smokegrenade_detonate', smoke_end: 'smokegrenade_expired',
  flash_explode: 'flashbang_detonate', he_explode: 'hegrenade_detonate',
  decoy_start: 'decoy_started', decoy_end: 'decoy_detonate',
  inferno_start: 'inferno_startburn', inferno_end: 'inferno_expire',
  player_flashed: 'player_blind', footstep: 'player_footstep',
  bomb_defuse_begin: 'bomb_begindefuse', bomb_defuse_aborted: 'bomb_abortdefuse'
}
const hitgroups = ['generic', 'head', 'chest', 'stomach', 'leftarm', 'rightarm', 'leftleg', 'rightleg', 'neck']

function pack_event(event: demo_event, player_indices: Map<string, number>): PackEvent {
  const actor = event.actor && player_indices.get(event.actor)
  const target = event.target && player_indices.get(event.target)
  const combat = ['player_death', 'player_hurt', 'player_flashed'].includes(event.kind)
  const data: Record<string, unknown> = {
    user_idx: combat ? target : actor,
    attacker_idx: combat ? actor : undefined,
    assister_idx: event.assister && player_indices.get(event.assister),
    weapon: event.weapon,
    dmg_health: event.damage,
    health: event.health,
    hitgroup: hitgroups[event.hit_group ?? 0],
    blind_duration: event.duration,
    winner: event.actor_team,
    headshot: event.headshot,
    penetrated: event.penetrated,
    thrusmoke: event.through_smoke,
    noscope: event.noscope,
    attackerblind: event.attacker_blind,
    assistedflash: event.flash_assist,
    entityid: event.entity_id,
    x: event.position?.x,
    y: event.position?.y,
    z: event.position?.z,
    text: event.text,
    callout: event.callout,
  }
  return { tick: event.tick, kind: event_kinds[event.kind] ?? event.kind, data }
}

export async function create_local_pack(id: string, progress: (loaded: number, total: number, map: string) => void): Promise<Pack> {
  const path = '/api/matches/' + encodeURIComponent(id)
  const info = await local_request<match>(path)
  const tick_step = Math.max(1, Math.round(info.tickrate / 32))
  const weapons = ['none']
  const weapon_indices = new Map<string, number>()
  const player_indices = new Map(info.players.map((person, index) => [person.id, index]))
  const pack: Pack = {
    local_id: id, economy: [],
    header: { version: 1, map: info.map, server_name: '', game_build: '', tick_rate: info.tickrate,
      sample_hz: info.tickrate / tick_step, tick_step, weapons, rounds: [],
      players: info.players.map((person) => ({ steamid: person.id, name: person.name, team_by_round: [], color_by_round: [], crosshair: null })) },
    voice: { indexed: info.voice_indexed === true, rounds: [] },
    rounds: [], events: [], grenades: [], inventory: [], entities: [], entityChanges: [], ground: [], chat: []
  }
  function weapon_index(weapon: string) {
    if (!weapon) return 0
    const found = weapon_indices.get(weapon)
    if (found !== undefined) return found
    if (weapons.length >= 256) return 0
    const next = weapons.length
    weapons.push(weapon)
    weapon_indices.set(weapon, next)
    return next
  }
  let previous_team = 0
  let score_t = 0
  let score_ct = 0
  for (const round of info.rounds) {
    progress(pack.rounds.length, info.rounds.length, info.map)
    const data = await local_request<round_data>(`${path}/rounds/${round.number}`)
    const first_tick = data.start_tick
    const end_tick = data.end_tick
    const post_end_tick = data.post_end_tick ?? end_tick
    const size = Math.ceil((post_end_tick - first_tick) / tick_step) + 1
    const round_index = pack.rounds.length
    const live = data.frames.find((frame) => frame.tick >= data.live_tick)
    const running = live?.players.filter((p) => p.team === 2 || p.team === 3) ?? []
    const pistol = running.length >= 6 && running.some((p) => p.money > 0 || p.spent > 0) &&
      running.every((p) => p.money + p.spent <= 800)
    pack.economy?.push(round_economy(data, info.tickrate, pistol))
    const tracks = info.players.map(() => player_track(size))
    const teams = info.players.map(() => 0)
    const colors = info.players.map(() => new Map<PlayerColor, number>())
    const prior_inventory = new Map<number, string>()
    const frames = data.frames
    let current = 0
    for (let k = 0; k < size; k++) {
      const tick = Math.min(post_end_tick, first_tick + k * tick_step)
      while (current + 1 < frames.length && frames[current + 1].tick <= tick) current++
      for (const player of frames[current]?.players ?? []) {
        const index = player_indices.get(player.id)
        if (index === undefined) continue
        if ((player.team === 2 || player.team === 3) && (!teams[index] || tick <= data.live_tick)) teams[index] = player.team
        const color = recorded_color(player.color, info.player_color_version)
        if (color && player.team === teams[index] && tick >= data.live_tick && tick <= end_tick) {
          const counts = colors[index]
          counts.set(color, (counts.get(color) ?? 0) + 1)
        }
        write_player(tracks[index], k, player, weapon_index(player.weapon))
        if (!player.inventory) continue
        const key = player.inventory.join(',')
        if (prior_inventory.get(index) !== key) {
          prior_inventory.set(index, key)
          pack.inventory.push({ round: round_index, player: index, tick, items: player.inventory.map(weapon_index).filter(Boolean) })
        }
      }
    }
    teams.forEach((team, index) => {
      pack.header.players[index].team_by_round.push(team)
      const assigned = [...colors[index]].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
      pack.header.players[index].color_by_round?.push(assigned)
    })
    const first_team = teams[0]
    if (previous_team > 0 && first_team > 0 && previous_team !== first_team) [score_t, score_ct] = [score_ct, score_t]
    if (first_team > 0) previous_team = first_team
    if (round.winner === 2) score_t++
    if (round.winner === 3) score_ct++
    pack.header.rounds.push({ number: round.number, start_tick: first_tick, freeze_end_tick: Math.max(first_tick, round.live_tick),
      end_tick, post_end_tick, reason: data.events.find((event) => event.kind === 'round_end')?.reason ?? '',
      winner: round.winner, score_t, score_ct, samples: size })
    pack.rounds.push({ players: tracks })
    pack.voice?.rounds.push((data.voice ?? []).flatMap((packet) => {
      const player = player_indices.get(packet.player)
      return player === undefined ? [] : [{ ...packet, player }]
    }))
    for (const event of data.events) {
      if (event.kind === 'chat') {
        if (!event.text) continue
        pack.chat.push({ round: round_index, tick: event.tick, kind: 'say',
          player: player_indices.get(event.actor ?? '') ?? 255, channel: null, dead: false, text: event.text })
      } else {
        pack.events.push(pack_event(event, player_indices))
      }
    }
    const detonation_kinds = new Set(['smoke_start', 'flash_explode', 'he_explode', 'decoy_start', 'inferno_start'])
    const detonations = data.events.filter((event) => detonation_kinds.has(event.kind))
    for (const grenade of data.grenades ?? []) {
      const release = grenade.start_tick
      const burst = detonations.find((event) => event.entity_id === grenade.id && event.tick >= release && event.tick <= grenade.end_tick + tick_step)
      const end_tick = burst?.tick ?? grenade.end_tick
      const points = grenade.points.filter((point) => point.tick <= end_tick)
      if (burst?.position) {
        if (points.at(-1)?.tick === burst.tick) points.pop()
        points.push({ tick: burst.tick, position: burst.position })
      }
      const end = points.at(-1)
      if (!end || points.length < 2 || end.tick <= release) continue
      const samples = Math.ceil((end.tick - release) / tick_step) + 1
      const x = new Int16Array(samples)
      const y = new Int16Array(samples)
      const z = new Int16Array(samples)
      let i = 0
      for (let k = 0; k < samples; k++) {
        const tick = Math.min(end.tick, release + k * tick_step)
        while (i + 1 < points.length && points[i + 1].tick <= tick) i++
        const a = points[i]
        const b = points[i + 1] ?? a
        const ratio = b.tick > a.tick ? Math.max(0, (tick - a.tick) / (b.tick - a.tick)) : 0
        x[k] = position_axis(a.position.x + (b.position.x - a.position.x) * ratio)
        y[k] = position_axis(a.position.y + (b.position.y - a.position.y) * ratio)
        z[k] = position_axis(a.position.z + (b.position.z - a.position.z) * ratio)
      }
      pack.grenades.push({ entity_id: grenade.id, kind: grenade.kind, thrower: player_indices.get(grenade.thrower) ?? 255,
        start_tick: release, detonate_tick: end_tick, expire_tick: end_tick, samples, x, y, z,
        source_points: points.map((point) => ({ tick: point.tick, ...point.position })), dense: grenade.dense, bounces: grenade.bounces })
    }
  }
  return pack
}

