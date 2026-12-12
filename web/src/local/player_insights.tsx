import { useEffect, useMemo, useState } from 'react'
import type { Pack } from '../pack/types'
import { highlightLabel, highlightsOf } from '../sim/highlights'
import type { Highlight } from '../sim/highlights'
import { newPlayerState, playerStateAt } from '../sim/sample'
import { roundRecord, statsThrough } from '../sim/stats'
import { timelineFor } from '../sim/timeline'
import { highlightSegment } from '../state/reel'
import { playbackStore, usePlayback } from '../state/store'
import { close_review } from './review'

function role_at(pack: Pack, player: number, last_round: number, tick: number) {
  const count = { awp: 0, opening: 0, support: 0, kills: 0 }
  for (let round = 0; round <= last_round; round++) {
    const record = roundRecord(pack, round, round === last_round ? tick : undefined).players[player]
    if (!record) continue
    count.kills += record.kills
    count.opening += Number(record.openingWin) + Number(record.openingLoss)
    count.support += record.flashAssists + record.utilityDamage / 60
    const team = pack.header.players[player].team_by_round[round]
    for (const kill of timelineFor(pack).kills(round)) {
      if (round === last_round && kill.tick > tick) break
      if (kill.attacker === player && kill.weapon === 'awp' && team !== pack.header.players[kill.victim]?.team_by_round[round]) count.awp++
    }
  }
  if (count.awp >= 3 && count.awp > count.kills * .4) return 'AWPer'
  if (count.opening >= 3 && count.opening >= count.support) return 'Entry'
  if (count.support >= 3) return 'Support'
  return count.kills >= 3 ? 'Rifler' : 'Insufficient data'
}

function shot_movement(pack: Pack, player: number, round: number, tick: number) {
  const track = pack.rounds[round]?.players[player]
  if (!track) return 'Off server'
  const info = pack.header.rounds[round]
  const state = playerStateAt(track, info, tick, pack.header, newPlayerState())
  if (!state.present) return 'Dead'
  const earlier = playerStateAt(track, info, tick - pack.header.tick_rate * .15, pack.header, newPlayerState())
  const yaw = state.yaw * Math.PI / 180
  const x = state.x - earlier.x
  const y = state.y - earlier.y
  const sideways = Math.abs(x * Math.sin(yaw) - y * Math.cos(yaw))
  const recent_shot = timelineFor(pack).shots(round).some((shot) => shot.player === player && shot.tick <= tick && shot.tick >= tick - pack.header.tick_rate * .35)
  if (earlier.present && sideways > 12 && sideways > Math.hypot(x, y) * .55 && recent_shot) return 'Swinging / firing'
  if (state.speed >= 65) return 'Moving'
  return 'Holding'
}

export function PlayerInsights({ player, radar_only, on_close }: { player: number; radar_only: boolean; on_close: () => void }) {
  const pack = usePlayback((s) => s.pack)
  const round = usePlayback((s) => s.round)
  const tick = usePlayback((s) => s.pack ? Math.floor(s.tick / Math.max(1, s.pack.header.tick_rate / 4)) * (s.pack.header.tick_rate / 4) : 0)
  const [filter, set_filter] = useState('all')
  const clips = useMemo(() => pack ? highlightsOf(pack).filter((item) => item.player === player) : [], [pack, player])
  const shown = clips.filter((clip) => filter === 'all' || filter === 'ace' && clip.kinds.includes('ace') ||
    filter === 'clutch' && clip.kinds.includes('clutch') || clip.kinds.includes('clutch') && String(clip.vs) === filter)
  const info = pack?.header.rounds[round]
  const current = info && pack ? Math.min(info.end_tick, Math.max(info.start_tick, tick)) : 0
  const stats = useMemo(() => pack && info ? statsThrough(pack, round, current)[player] : null, [pack, info, round, current, player])
  const role = useMemo(() => pack && info ? role_at(pack, player, round, current) : '—', [pack, info, player, round, current])
  useEffect(() => set_filter('all'), [player])
  if (!pack || !info) return null
  function play(clip: Highlight) {
    if (!pack) return
    const state = playbackStore.getState()
    close_review()
    state.startReel('highlights', highlightSegment(pack, clip, true).map((segment) => ({ ...segment, radar: radar_only })), 'continue')
    on_close()
  }
  return <>
    <dl className="local_stat_grid">
      <div><dt>Rating</dt><dd>{stats?.rounds ? stats.rating.toFixed(2) : '—'}</dd></div>
      <div><dt>Inferred role</dt><dd>{role}</dd></div>
      <div><dt>At this tick</dt><dd>{shot_movement(pack, player, round, current)}</dd></div>
    </dl>
    <label className="local_picker">Highlights
      <select value={filter} onChange={(event) => set_filter(event.currentTarget.value)}>
        <option value="all">All highlights</option>
        <option value="clutch">All won clutches</option>
        <option value="2">1v2 clutch</option>
        <option value="3">1v3 clutch</option>
        <option value="ace">Ace</option>
      </select>
    </label>
    <div className="local_incidents">
      {shown.length === 0 && <p>No matching highlights for this player.</p>}
      {shown.map((clip, i) => <button type="button" key={`${clip.round}-${clip.tick}-${i}`} onClick={() => play(clip)}>
        <small>Round {pack.header.rounds[clip.round].number}</small>
        <strong>{highlightLabel(clip)}</strong>
      </button>)}
    </div>
  </>
}
