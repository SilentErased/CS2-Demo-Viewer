import { describe, expect, it } from 'vitest'
import type { player_state, round_data } from '../../frontend/src/types'
import { round_economy } from '../src/local/economy_model'
import { flight_at, flight_segments } from '../src/local/grenade_flight'
import { throw_replay_start } from '../src/local/lineups'
import type { Grenade } from '../src/pack/types'

describe('local IGL tools', () => {
  it('keeps a saved loadout recommendation independent of the recorded purchase', () => {
    const players = Array.from({ length: 5 }, (_, index) => ({
      id: String(index), team: 2, alive: true, weapon: 'weapon_glock', money: 1500, spent: 0, utility: 0, equipment_value: 200
    }) as player_state)
    const from = { tick: 100, players }
    const to = { tick: 200, players: players.map((p) => ({ ...p, money: 0, spent: 1500 })) }
    const round = { start_tick: 100, live_tick: 200, frames: [from, to] } as round_data
    expect(round_economy(round, 64, false)[0]).toMatchObject({ actual: 'Force buy', recommended: 'Full eco', assessment: 'Review' })
  })
  it('preserves observed bounces and never interpolates a large recording gap', () => {
    const flight = { source_points: [{ tick: 0, x: 0, y: 0, z: 0 }, { tick: 2, x: 1, y: 0, z: 0 },
      { tick: 24, x: -1, y: 0, z: 0 }, { tick: 25, x: -2, y: 0, z: 1 }], bounces: [2] } as Grenade
    expect(flight_at(flight, 2, 64)?.x).toBe(1)
    expect(flight_at(flight, 1, 64)?.z).toBe(0)
    expect(flight_at(flight, 13, 64)).toBeNull()
    expect(flight_segments(flight, 64)).toHaveLength(2)
  })

  it('starts a lineup in POV with the selected setup time and clamps to round start', () => {
    expect(throw_replay_start(100, 1000, 64, 8)).toBe(488)
    expect(throw_replay_start(100, 420, 64, 10)).toBe(100)
  })
})
