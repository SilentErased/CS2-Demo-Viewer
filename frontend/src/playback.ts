import type { frame, player_state, round_data, vec } from './types'

export const unit = 0.0254

export function scene_point(p: vec): [number, number, number] {
  return [p.y * unit, p.z * unit, p.x * unit]
}

export function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value))
}

export function clock_label(seconds: number) {
  seconds = Math.max(0, Math.floor(seconds))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const mix = (a: number, b: number, weight: number) => a + (b - a) * weight
const angle = (a: number, b: number, weight: number) => a + (((b - a) % 360 + 540) % 360 - 180) * weight

function blend(player: player_state, next: player_state | undefined, weight: number): player_state {
  if (!next || !player.alive || player.alive !== next.alive || player.team !== next.team) return player
  const a = player.position
  const b = next.position
  if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 384) return player
  return {
    ...player,
    position: { x: mix(a.x, b.x, weight), y: mix(a.y, b.y, weight), z: mix(a.z, b.z, weight) },
    yaw: angle(player.yaw, next.yaw, weight),
    pitch: angle(player.pitch, next.pitch, weight),
    eye_height: mix(player.eye_height, next.eye_height, weight)
  }
}

export function sample(data: round_data, tick: number): frame {
  const { frames } = data
  let left = 0
  let right = frames.length
  while (left < right) {
    const mid = (left + right) >>> 1
    if (frames[mid].tick <= tick) left = mid + 1
    else right = mid
  }
  const frame = frames[Math.max(0, left - 1)]
  const next = frames[left]
  if (!next || next === frame || tick <= frame.tick) return frame
  const weight = clamp((tick - frame.tick) / (next.tick - frame.tick), 0, 1)
  return { ...frame, players: frame.players.map((player) => blend(player, next.players.find((p) => p.id === player.id), weight)) }
}

export function bounds(data: round_data) {
  const low = { x: Infinity, y: Infinity, z: Infinity }
  const high = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (let i = 0; i < data.frames.length; i += 8) {
    for (const p of data.frames[i].players) {
      if (!p.alive) continue
      for (const key of ['x', 'y', 'z'] as const) {
        low[key] = Math.min(low[key], p.position[key])
        high[key] = Math.max(high[key], p.position[key])
      }
    }
  }
  if (!Number.isFinite(low.x)) return { low: { x: -1000, y: -1000, z: 0 }, high: { x: 1000, y: 1000, z: 200 } }
  return { low, high }
}

export const team_color = (team: number) => team === 2 ? '#efa95c' : '#69baf4'

export const map_name = (raw: string) => {
  const names: Record<string, string> = { dust2: 'Dust II', nuke: 'Nuke', mirage: 'Mirage', inferno: 'Inferno', anubis: 'Anubis', ancient: 'Ancient', vertigo: 'Vertigo' }
  const key = raw.replace(/^de_/, '')
  return names[key] ?? key.replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase())
}
