import { useEffect, useState } from 'react'
import type { analysis } from '../../../frontend/src/types'
import { player_color, side_label } from '../pack/player_colors'
import { mapName } from '../components/hud/models'
import { playbackStore, usePlayback } from '../state/store'
import { AssetSetup, type asset_state } from './asset_setup'
import { PlayerInsights } from './player_insights'
import { Igl } from './igl'
import { Lineups } from './lineups'
import { use_voice } from './voice'
import { local_request } from './replay'
import { clear_review, close_review, jump_to_mistake, set_review_lead, use_local_review, watch_mistake } from './review'

const names: Record<string, string> = {
  MISSED_TRADE: 'Missed trade', DRY_PEEK_AWP: 'Dry peek into a sniper', GREEDY_REPEEK: 'Unfavorable repeek',
  UTILITY_IN_HAND: 'Utility in hand', FULL_UTIL_DEATH: 'Unused utility', ISOLATED_DEATH: 'Isolated opening death',
  BAD_RELOAD_TIMING: 'Exposed reload', FORCE_BUY_DESYNC: 'Force buy desync', MOVING_INACCURACY: 'Moving inaccuracy',
  POST_PLANT_THROW: 'Post-plant overpeek', BLIND_DEATH: 'Friendly flash death',
  EXPOSED_WHILE_FLASHED: 'Caught while flashed', AIRBORNE_RIFLE_SHOT: 'Rifle shot in the air',
  OVERPEEK_MULTIPLE_ANGLES: 'Overpeek into two angles', WEAPON_SWAP_OPTION: 'Consider a weapon swap',
  EMPTY_MAGAZINE_DUEL: 'Duel with an empty magazine', BOMB_CLOCK_EXPIRED: 'Ran out of time with the bomb'
}

function evidence_line(evidence: Record<string, string | number | boolean>) {
  const parts: string[] = []
  if (typeof evidence.low_hp === 'number') parts.push(`${evidence.low_hp} HP with rifle · ${evidence.high_hp} HP with AWP · ${evidence.distance} units apart`)
  if (typeof evidence.angle_separation_degrees === 'number') parts.push(`Angles ${evidence.angle_separation_degrees}° apart`)
  if (typeof evidence.moved_from_cover_units === 'number') parts.push(`Moved ${evidence.moved_from_cover_units} units from cover`)
  if (typeof evidence.seconds_between === 'number') parts.push(`Repeek after ${evidence.seconds_between.toFixed(1)}s`)
  if (typeof evidence.repeek_offset_units === 'number') parts.push(`Offset ${evidence.repeek_offset_units} units`)
  if (typeof evidence.visible_seconds === 'number') parts.push(`Trade line open ${evidence.visible_seconds.toFixed(1)}s`)
  return parts.join(' · ')
}

function timestamp(seconds: number) {
  const time = Math.floor(seconds)
  return Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0')
}

export function CompanionBar({ id, map, radar_only, needs_assets, on_assets_settled }: {
  id: string; map?: string | null; radar_only: boolean; needs_assets: boolean; on_assets_settled: (state: asset_state) => void
}) {
  const pack = usePlayback((state) => state.pack)
  const round = usePlayback((state) => state.round)
  const review = use_local_review((state) => state.review)
  const lead = use_local_review((state) => state.lead)
  const lineup = use_local_review((state) => state.lineup)
  const [panel, set_panel] = useState<'mistakes' | 'players' | 'voice' | 'lineups' | 'igl' | null>(null)
  const [player_id, set_player_id] = useState(() => localStorage.getItem('cs2viewer_player_id') ?? localStorage.getItem('cs2viewer_identity') ?? '')
  const [voice_id, set_voice_id] = useState(() => localStorage.getItem('cs2viewer_voice_player_id') ?? localStorage.getItem('cs2viewer_identity') ?? '')
  const [gain_level, set_gain_level] = useState(() => {
    const saved = localStorage.getItem('cs2viewer_voice_gain')
    const value = saved === null ? 1 : Number(saved)
    return Number.isFinite(value) ? Math.min(2, Math.max(0, value)) : 1
  })
  const [mistake_filter, set_mistake_filter] = useState('all')
  const [report, set_report] = useState<analysis | null>(null)
  const [error, set_error] = useState('')
  const players = pack?.header.players
  const target = players?.find((player) => player.steamid === player_id)?.steamid ?? players?.[0]?.steamid

  const target_index = players?.findIndex((player) => player.steamid === target) ?? -1
  const voice_index = players?.findIndex((player) => player.steamid === voice_id) ?? -1
  const voice_team = players?.[voice_index]?.team_by_round[round]
  const voice = use_voice(pack, voice_index, gain_level, panel === 'voice')
  const round_packets = pack?.voice?.rounds[round] ?? []
  const round_speakers = new Set(round_packets.map((packet) => packet.player))
  const matching_team_audio = voice_team && round_packets.some((packet) => {
    const side = packet.team || players?.[packet.player]?.team_by_round[round]
    return (side === 2 || side === 3) && (voice.filter === 'team' ? side === voice_team : side !== voice_team)
  })
  function choose_player(value: string) {
    if (review) close_review()
    set_error('')
    set_report(null)
    set_mistake_filter('all')
    use_local_review.setState({ mistakes: [] })
    set_player_id(value)
    localStorage.setItem('cs2viewer_player_id', value)
  }
  function switch_panel(next: typeof panel) { set_panel((current) => current === next ? null : next) }

  useEffect(() => {
    if (!target) return
    const cancel = new AbortController()
    local_request<analysis>(`/api/matches/${encodeURIComponent(id)}/analysis?player_id=${encodeURIComponent(target)}`, cancel.signal)
      .then((data) => {
        if (cancel.signal.aborted) return
        set_report(data)
        use_local_review.setState({ mistakes: data.mistakes })
      })
      .catch((reason: unknown) => { if (!cancel.signal.aborted) set_error(String(reason)) })
    return () => cancel.abort()
  }, [id, target, radar_only])

  useEffect(() => () => { clear_review(); use_local_review.setState({ mistakes: [] }) }, [])
  useEffect(() => {
    if (!review || !pack) return
    const follow = pack.header.players.findIndex((player) => player.steamid === review.player_id)
    const round = pack.header.rounds.findIndex((entry) => entry.number === review.round)
    if (round >= 0) return watch_mistake(playbackStore, review, round, follow)
  }, [pack, review])

  useEffect(() => {
    if (!lineup) return
    return playbackStore.subscribe((state, previous) => {
      if (use_local_review.getState().lineup !== lineup) return
      if (state.round !== lineup.round || previous.reel?.kind === 'lineup' && state.reel?.kind !== 'lineup') clear_review()
    })
  }, [lineup])

  const data = report?.player_id === target ? report : null
  const mistakes = data?.mistakes.filter((item) => mistake_filter === 'all' ||
    (mistake_filter === 'tactical' ? !['MOVING_INACCURACY', 'AIRBORNE_RIFLE_SHOT'].includes(item.code) : item.code === mistake_filter)) ?? []
  const breakdown = new Map<string, number>()
  for (const item of data?.mistakes ?? []) breakdown.set(item.code, (breakdown.get(item.code) ?? 0) + 1)
  return <div className="local_bar">
    <a className="local_brand" href="/"><img src="/cs2-logo.svg" width="29" height="29" alt="" /> CS2 Tactical</a>
    {map && <span className="local_map">{mapName(map)}</span>}
    {needs_assets && <AssetSetup id={id} on_settled={on_assets_settled} />}
    {voice.loading && <span className="local_top_progress" title="Decoding recorded voice">
      <progress aria-label="Voice decoding progress" max={voice.progress.total || 1} value={voice.progress.done} />
      <small>Voice {Math.floor(voice.progress.done / Math.max(1, voice.progress.total) * 100)}%</small>
    </span>}
    <div className="local_actions">
      {review && <button type="button" onClick={close_review}>Exit review</button>}
      {lineup && <button type="button" onClick={() => {
        const state = playbackStore.getState()
        if (state.reel?.kind === 'lineup') state.endReel()
        clear_review()
      }}>Hide trajectory</button>}
      <button type="button" aria-expanded={panel === 'igl'} onClick={() => switch_panel('igl')} disabled={!pack}>Economy &amp; IGL</button>
      <button type="button" aria-expanded={panel === 'lineups'} onClick={() => switch_panel('lineups')} disabled={!pack}>Grenades</button>
      <button type="button" aria-expanded={panel === 'players'} onClick={() => switch_panel('players')} disabled={!target}>Players</button>
      <button type="button" aria-expanded={panel === 'voice'} onClick={() => switch_panel('voice')} disabled={!pack}>Voice{voice.enabled ? ' on' : ''}</button>
      <button type="button" aria-expanded={panel === 'mistakes'} onClick={() => switch_panel('mistakes')} disabled={!target}>
        Mistakes{data ? ` (${data.mistakes.length})` : ''}
      </button>
    </div>
    {pack && voice.speaking.length > 0 && <div className="voice_overlay" aria-label="Speaking now">
      {[3, 2, 0].map((team) => {
        const active = voice.speaking.filter((entry) => team === 0 ? ![2, 3].includes(entry.team) : entry.team === team)
        if (!active.length) return null
        return <div key={team} className="voice_team" data-side={team}>
          <span>{side_label(team)}{voice_team && team === voice_team ? ' · MY TEAM' : ''}</span>
          {active.map(({ player }) => <div key={player}><i style={{ background: player_color(pack.header, player, round) }} />
            <svg aria-label="Speaking" width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="7" y="2" width="6" height="10" rx="3"/><path d="M5 9a5 5 0 0 0 10 0M10 14v4M7 18h6"/></svg>
            <strong>{players?.[player]?.name}</strong>
          </div>)}
        </div>
      })}
    </div>}
    {panel && <section className="local_inspector" aria-label={panel === 'mistakes' ? 'Mistake inspector' : panel === 'players' ? 'Player highlights and stats' : panel === 'lineups' ? 'Grenade lineups' : panel === 'igl' ? 'Economy and IGL' : 'Recorded voice'}>
      <div className="local_inspector_header"><strong>{panel === 'mistakes' ? 'Tactical review' : panel === 'players' ? 'Player highlights and stats' : panel === 'lineups' ? 'Grenade lineups' : panel === 'igl' ? 'Economy and IGL' : 'Recorded voice'}</strong><button type="button" onClick={() => set_panel(null)} aria-label="Close inspector">×</button></div>
      {(panel === 'mistakes' || panel === 'players') && <label className="local_picker">{panel === 'players' ? 'Player' : 'Analyze player'}
        <select value={target ?? ''} onChange={(event) => choose_player(event.currentTarget.value)}>
          {players?.map((player) => <option key={player.steamid} value={player.steamid}>{player.name}</option>)}
        </select>
      </label>}
      {panel === 'igl' && <Igl id={id} player={target_index} />}
      {panel === 'lineups' && <Lineups radar_only={radar_only} on_close={() => set_panel(null)} />}
      {panel === 'players' && target_index >= 0 && <PlayerInsights player={target_index} radar_only={radar_only} on_close={() => set_panel(null)} />}
      {panel === 'voice' && <>
        {!pack?.voice?.indexed ? <p>Reimport this demo to check for recorded voice.</p> :
          voice.speakers.length === 0 ? <p>This demo has no playable recorded player voice.</p> :
          !voice.supported ? <p>Open this replay in a browser that supports Opus through WebCodecs, such as Chrome.</p> : <>
            <label className="local_picker">Your player
              <select value={voice_index >= 0 ? voice_id : ''} onChange={(event) => {
                set_voice_id(event.currentTarget.value)
                localStorage.setItem('cs2viewer_voice_player_id', event.currentTarget.value)
                voice.resume()
              }}>
                <option value="">Select your nickname</option>
                {players?.map((player) => <option key={player.steamid} value={player.steamid}>{player.name} · {side_label(player.team_by_round[round])}</option>)}
              </select>
            </label>
            <p>{voice_team === 2 || voice_team === 3 ? `Round ${round + 1} · your side: ${side_label(voice_team)}` : 'Choose your nickname to unlock team filters. Your side is read from the demo each round.'}</p>
            <label className="local_picker">Listen to
              <select value={voice_index < 0 ? 'all' : voice.filter} onChange={(event) => {
                const value = event.currentTarget.value
                if (value === 'all' || value === 'team' || value === 'opponents') voice.set_filter(value)
                voice.resume()
              }}>
                <option value="all">Everyone recorded</option>
                <option value="team" disabled={voice_index < 0}>My team</option>
                <option value="opponents" disabled={voice_index < 0}>Opponents</option>
              </select>
            </label>
            <button type="button" onClick={() => void voice.toggle()}>{voice.enabled ? 'Turn voice off' : 'Turn voice on'}</button>
            <label className="local_picker">Voice volume
              <input type="range" min="0" max="2" step=".05" value={gain_level} onChange={(event) => {
                const value = Number(event.currentTarget.value)
                set_gain_level(value)
                localStorage.setItem('cs2viewer_voice_gain', String(value))
              }} />
            </label>
            {voice.enabled && voice.audio_state !== 'running' && <button type="button" onClick={voice.resume}>Resume audio</button>}
            {voice.loading && <p role="status">Decoding voice · {voice.progress.done}/{voice.progress.total} packets · {voice.progress.total - voice.progress.done} left</p>}
            {!round_speakers.size ? <p>No attributed voice packets in this round.</p> :
              voice_index >= 0 && voice.filter !== 'all' && !matching_team_audio && <p>No recorded voice matched this team in this round. Try Everyone recorded.</p>}
            <div className="voice_speakers">
              {voice.speakers.map((player) => <div key={player} data-speaking={voice.speaking.some((entry) => entry.player === player)}><span>
                <i style={{ background: pack && player_color(pack.header, player, round) || undefined }} />{players?.[player]?.name}
                <small>{side_label(players?.[player]?.team_by_round[round])}{round_speakers.has(player) ? '' : ' · no audio this round'}</small>
              </span><button type="button"
                aria-pressed={voice.muted.has(player)} onClick={() => voice.mute(player)}>{voice.muted.has(player) ? 'Unmute' : 'Mute'}</button></div>)}
            </div>
            {voice.message && <p role="alert">{voice.message}</p>}
          </>}
      </>}
      {panel === 'mistakes' && (error ? <p role="alert">{error}</p> : !data ? <p role="status">Analyzing the match…</p> : <>
        {!data.collision_available && <p>Export map collision to enable cover and sightline rules.</p>}
        <label className="local_picker">Start before incident
          <select value={lead} onChange={(event) => set_review_lead(Number(event.currentTarget.value))}>
            <option value={2}>2 seconds</option><option value={4}>4 seconds · default</option>
            <option value={8}>8 seconds</option><option value={20}>Full context · up to 20 seconds</option>
          </select>
        </label>
        <label className="local_picker">Finding type
          <select value={mistake_filter} onChange={(event) => set_mistake_filter(event.currentTarget.value)}>
            <option value="all">All findings ({data.mistakes.length})</option>
            <option value="tactical">Tactical findings without movement</option>
            {[...breakdown].map(([code, count]) => <option key={code} value={code}>{names[code] ?? code} ({count})</option>)}
          </select>
        </label>
        {mistakes.length === 0 && <p>No matching findings for this player.</p>}
        <div className="local_incidents">
          {mistakes.map((item) => <button type="button" key={item.id} data-severity={item.severity}
            aria-pressed={item.id === review?.id} onClick={() => { jump_to_mistake(item); set_panel(null) }}>
            <small>{item.severity} · R{item.round} · {timestamp(item.seconds)}</small>
            <strong>{names[item.code] ?? item.code}</strong>
            <span>{item.feedback}</span>
            {evidence_line(item.evidence) && <small>{evidence_line(item.evidence)}</small>}
          </button>)}
        </div>
      </>)}
    </section>}
  </div>
}
