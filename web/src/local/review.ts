import { create } from 'zustand'
import type { mistake } from '../../../frontend/src/types'
import type { Grenade, RoundInfo } from '../pack/types'
import { playbackStore, type PlaybackStore } from '../state/store'

type reviewed_lineup = { round: number; flight?: Grenade; chase?: boolean }
type review_state = {
  review: mistake | null
  lineup: reviewed_lineup | null
  mistakes: mistake[]
  outlined: ReadonlySet<number>
  auto_pov: boolean
  lead: number
}

const read_lead = () => {
  try {
    const value = Number(localStorage.getItem('cs2viewer_review_lead'))
    if ([2, 4, 8, 20].includes(value)) return value
  } catch {}
  return 4
}

export const use_local_review = create<review_state>(() => ({
  review: null, lineup: null, mistakes: [], outlined: new Set(), auto_pov: false, lead: read_lead()
}))

export function set_review_lead(lead: number) {
  if (![2, 4, 8, 20].includes(lead)) return
  use_local_review.setState({ lead })
  try { localStorage.setItem('cs2viewer_review_lead', String(lead)) } catch {}
}

export function review_start_tick(item: mistake, round: RoundInfo, rate: number, lead: number) {
  if (lead >= 20) return Math.max(round.start_tick, item.review_tick)
  const earliest = Math.max(round.start_tick, item.tick - Math.round(lead * rate))
  const first_peek = item.evidence.first_contact_tick
  const first_shot = item.evidence.shot_tick
  const cue = typeof first_peek === 'number' ? first_peek : first_shot
  if (lead >= 4 && typeof cue === 'number' && cue <= item.tick && cue >= item.tick - 7 * rate)
    return Math.max(round.start_tick, Math.min(earliest, cue - Math.round(rate)))
  return earliest
}

export function jump_to_mistake(item: mistake) {
  const state = playbackStore.getState()
  const pack = state.pack
  const index = pack?.header.players.findIndex((player) => player.steamid === item.player_id) ?? -1
  const round = pack?.header.rounds.findIndex((entry) => entry.number === item.round) ?? -1
  if (index < 0 || round < 0 || !pack) return
  const info = pack.header.rounds[round]
  const ids = new Set([item.player_id, ...item.related_ids])
  const outlined = new Set<number>()
  pack.header.players.forEach((player, i) => { if (ids.has(player.steamid)) outlined.add(i) })
  clear_review()
  state.seekRound(round)
  state.setFollow(index, true, { save: false })
  if (use_local_review.getState().auto_pov || !state.radar) state.setCamera('pov')
  state.seekTick(review_start_tick(item, info, pack.header.tick_rate, use_local_review.getState().lead))
  use_local_review.setState({ review: item, outlined })
  playbackStore.getState().play()
}

export function clear_review() {
  use_local_review.setState({ review: null, lineup: null, outlined: new Set() })
}

export function close_review() {
  clear_review()
  playbackStore.getState().pause()
}

export function watch_mistake(store: PlaybackStore, item: mistake, round: number, follow: number) {
  let stopped_at_incident = false
  return store.subscribe((state, previous) => {
    if (use_local_review.getState().review !== item) return
    if (state.round !== round) {
      const old_round = state.pack?.header.rounds[round]
      const new_round = state.pack?.header.rounds[state.round]
      const window = (state.pack?.header.tick_rate ?? 64) * state.speed * .26
      if (old_round && new_round && state.playing && previous.playing && previous.tick < item.tick &&
          !stopped_at_incident && previous.round === round && state.round === round + 1 &&
          old_round.post_end_tick - previous.tick + state.tick - new_round.start_tick <= window) {
        stopped_at_incident = true
        store.setState({ round, tick: item.tick, playing: false })
      } else clear_review()
      return
    }
    if (!stopped_at_incident && state.playing && previous.tick < item.tick && state.tick >= item.tick &&
        state.tick - previous.tick <= Math.max(1, (state.pack?.header.tick_rate ?? 64) * state.speed * .26)) {
      stopped_at_incident = true
      store.setState({ tick: item.tick, playing: false })
      return
    }
    if (state.playing && state.tick >= item.tick) {
      clear_review()
      return
    }
    if (follow >= 0 && (state.follow !== follow || state.camera !== 'pov' && !state.radar || state.director))
      store.setState({ follow, followPinned: true, director: false, camera: 'pov' })
  })
}
