import type { player_state, round_data } from '../../../frontend/src/types'

export type buy_type = 'Full buy' | 'Force buy' | 'Eco' | 'Full eco' | 'Pistol'
export type economy_player = {
  id: string; cash: number; spent: number; remaining: number; loadout: number
  weapon: string; utility: number; carry: number
}
export type team_buy = {
  side: number; actual: buy_type; recommended: buy_type; assessment: 'Aligned' | 'Review'
  rationale: string; average: number; players: economy_player[]
}

const primary = /^(?:weapon_)?(ak47|m4a1|m4a1_silencer|awp|aug|sg556|ssg08|scar20|g3sg1|famas|galilar|mp9|mp7|mac10|p90|ump45|bizon|mp5sd|nova|xm1014|mag7|sawedoff|m249|negev)$/

function loadout_value(player: player_state) { return player.equipment_value || 0 }

export function round_economy(data: round_data, rate: number, pistol: boolean): team_buy[] {
  const after = data.frames.find((frame) => frame.tick >= data.live_tick && frame.players.some((p) => p.alive))
  if (!after || after.tick > data.live_tick + rate) return []
  const before = data.frames.find((frame) => frame.tick >= data.start_tick && frame.tick <= after.tick &&
    frame.players.filter((p) => p.team === 2 || p.team === 3).length >= after.players.filter((p) => p.team === 2 || p.team === 3).length)
  return [2, 3].flatMap((side) => {
    const players: economy_player[] = after.players.filter((p) => p.team === side && p.alive).map((p) => {
      const earlier = before?.players.find((who) => who.id === p.id)
      const weapon = p.inventory?.find((name) => primary.test(name)) ?? p.weapon
      return { id: p.id, cash: Math.max(earlier?.money ?? 0, p.money + Math.max(0, p.spent)),
        carry: earlier && before?.tick !== after.tick ? loadout_value(earlier) : 0, remaining: p.money, spent: Math.max(0, p.spent), loadout: loadout_value(p), weapon, utility: p.utility }
    })
    const count = players.length
    if (count < 3) return []
    const average = Math.round(players.reduce((sum, p) => sum + p.cash, 0) / count)
    const spend = players.reduce((sum, p) => sum + p.spent, 0) / count
    const armed = players.filter((p) => primary.test(p.weapon) && p.loadout >= 3000).length
    const can_buy = players.filter((p) => p.cash >= (side === 3 ? 4700 : 4200) ||
      p.carry >= 3200).length
    const can_force = players.filter((p) => p.cash >= 2300 || p.carry >= 2500).length
    const full_count = Math.ceil(count * .8)
    const actual: buy_type = pistol ? 'Pistol' : armed >= full_count ? 'Full buy' : spend >= 1500 || armed >= Math.ceil(count / 2) ? 'Force buy' : spend <= 350 ? 'Full eco' : 'Eco'
    const recommended: buy_type = pistol ? 'Pistol' : can_buy >= full_count ? 'Full buy' :
      can_force >= full_count && (average < 3200 || players.filter((p) => p.carry >= 2500).length >= 2) ? 'Force buy' :
      average < 1900 || can_force <= 1 ? 'Full eco' : 'Eco'
    const assessment = actual === recommended ? 'Aligned' : 'Review'
    const rationale: Record<buy_type, string> = {
      Pistol: 'Coordinate armor and utility buys around the round plan.',
      'Full buy': 'Enough players can field a full kit. Drop for the lowest bankroll and assign utility before freeze time ends.',
      'Force buy': 'There is enough money or carried equipment for a coordinated force. Call one plan and keep the team on the same buy.',
      Eco: 'Limit each purchase so the team can afford rifles and utility together on the next buy.',
      'Full eco': 'The team lacks a credible shared buy. Keep purchases minimal and play for close-range upgrades.',
    }
    return [{ side, actual, recommended, assessment, rationale: rationale[recommended], average, players }]
  })
}
