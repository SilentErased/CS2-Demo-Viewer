import { afterEach, describe, expect, it } from 'vitest'
import type { mistake } from '../../frontend/src/types'
import { clear_review, review_start_tick, use_local_review, watch_mistake } from '../src/local/review'
import { createPlaybackStore } from '../src/state/store'
import { highlightSegment } from '../src/state/reel'
import { playbackPack } from './helpers/playback-pack'

const incident: mistake = {
  id: 'incident', code: 'GREEDY_REPEEK', severity: 'Major', feedback: 'Reset after contact.',
  player_id: 'player', related_ids: [], round: 1, tick: 640, review_tick: 100, seconds: 8.4,
  evidence: { first_contact_tick: 350 }
}

afterEach(clear_review)

describe('local review playback', () => {
  it('pauses once and resumes from the incident', () => {
    const store = createPlaybackStore({ storage: null })
    store.getState().setPack(playbackPack({ rounds: [{ start: 100, freeze: 200, end: 900 }, { start: 1000, end: 1800 }] }))
    store.getState().seekTick(635)
    use_local_review.setState({ review: incident })
    const unwatch = watch_mistake(store, incident, 0, -1)
    try {
      store.getState().play()
      store.setState({ tick: 648 })
      expect(store.getState()).toMatchObject({ tick: 640, playing: false })
      store.getState().play()
      expect(store.getState()).toMatchObject({ tick: 640, playing: true })
      store.setState({ tick: 648 })
      expect(store.getState()).toMatchObject({ tick: 648, playing: true })
      expect(use_local_review.getState().review).toBeNull()
    } finally { unwatch() }
  })

  it('keeps the first repeek in view with short context when it is close', () => {
    const pack = playbackPack({ rounds: [{ start: 100, freeze: 200, end: 900 }] })
    const round = pack.header.rounds[0]
    expect(review_start_tick(incident, round, 64, 2)).toBe(512)
    expect(review_start_tick(incident, round, 64, 4)).toBe(286)
    expect(review_start_tick(incident, round, 64, 20)).toBe(100)
  })

  it('keeps an uneventful clutch ending close to the round result', () => {
    const pack = playbackPack({ rounds: [{ start: 100, freeze: 150, end: 3200, post: 3300 }] })
    const [clip] = highlightSegment(pack, { round: 0, player: 0, kinds: ['clutch'], tick: 3200,
      from: 1200, to: 3300, vs: 2, kills: [], reel: true }, true)
    expect(clip).toMatchObject({ from: 2944, to: 3300, title: '1v2 clutch' })
  })
})
