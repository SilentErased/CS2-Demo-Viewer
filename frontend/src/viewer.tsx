import { Crosshair, ChevronLeft, ChevronRight, CircleAlert, Clock3, Focus, Layers3, LoaderCircle, Pause, Play, Radar, RotateCcw, ScanLine, Shield, Target, TriangleAlert, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { request } from './api'
import { Header } from './app'
import { clamp, clock_label, map_name, sample, team_color } from './playback'
import { RadarView } from './radar'
import { Scene } from './scene'
import type { analysis, camera_mode, match, mistake, round_data } from './types'

const names: Record<string, string> = {
  MISSED_TRADE: 'Missed trade', DRY_PEEK_AWP: 'Dry peek into a sniper', GREEDY_REPEEK: 'Unfavorable repeek',
  UTILITY_IN_HAND: 'Utility in hand', FULL_UTIL_DEATH: 'Unused utility', ISOLATED_DEATH: 'Isolated opening death',
  BAD_RELOAD_TIMING: 'Exposed reload', FORCE_BUY_DESYNC: 'Force buy desync', MOVING_INACCURACY: 'Moving inaccuracy',
  POST_PLANT_THROW: 'Post-plant overpeek', BLIND_DEATH: 'Friendly flash death'
}

const modes = [
  { id: 'free', name: 'Free camera', Icon: Layers3 },
  { id: 'pov', name: 'Player POV', Icon: Crosshair },
  { id: 'radar', name: 'Tactical radar', Icon: Radar }
] as const

type seek = { round: number; tick: number }
type round_result = { number: number; data: round_data | null; error?: string }
type analysis_result = { id: string; data?: analysis; error?: string }

export default function Viewer({ match_id }: { match_id: string }) {
  const [data, set_data] = useState<match | null>(null)
  const [error, set_error] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    request<match>('/api/matches/' + encodeURIComponent(match_id), { signal: abort.signal })
      .then(set_data).catch((error) => { if (!abort.signal.aborted) set_error(error.message) })
    return () => abort.abort()
  }, [match_id])

  if (!data) return <><Header /><div className="page_pending">
    {error ? <><CircleAlert size={24} /> {error} <a href="/">Import a demo</a></> : <><LoaderCircle className="spin" /> Loading replay…</>}
  </div></>
  return <Workspace key={data.id} data={data} />
}

function Workspace({ data }: { data: match }) {
  const first = data.rounds[0]
  const [round_number, set_round_number] = useState(first.number)
  const [round_result, set_round_result] = useState<round_result | null>(null)
  const playable = round_result?.number === round_number ? round_result.data : null
  const [selected_id, set_selected_id] = useState(() => {
    const saved = localStorage.getItem('cs2viewer_player_id')
    return data.players.find((p) => p.id === saved)?.id ?? data.players.find((p) => /^\d{17}$/.test(p.id))?.id ?? data.players[0]?.id ?? ''
  })
  const [findings, set_findings] = useState<analysis_result | null>(null)
  const report = findings?.id === selected_id ? findings.data : undefined
  const [mode, set_mode] = useState<camera_mode>('free')
  const [review, set_review] = useState<mistake | null>(null)
  const [playing, set_playing] = useState(false)
  const [speed, set_speed] = useState(1)
  const [display_tick, set_display_tick] = useState(first.live_tick)
  const clock = useRef(first.live_tick)
  const requested_seek = useRef<seek | null>(null)
  const round_info = data.rounds[round_number - 1]
  const rounds = data.rounds.length
  const map = map_name(data.map)
  const origin = data.rounds[0].start_tick

  useEffect(() => {
    const abort = new AbortController()
    request<round_data>(`/api/matches/${data.id}/rounds/${round_number}`, { signal: abort.signal })
      .then((next) => {
        if (abort.signal.aborted) return
        if (next.frames.length === 0) throw new Error('This round has no playback samples.')
        const wanted = requested_seek.current
        const start = wanted?.round === round_number ? wanted.tick : next.live_tick
        clock.current = clamp(start, next.start_tick, next.end_tick)
        set_display_tick(clock.current)
        set_round_result({ number: round_number, data: next })
      })
      .catch((error) => { if (!abort.signal.aborted) set_round_result({ number: round_number, data: null, error: error.message }) })
    return () => abort.abort()
  }, [data.id, round_number])

  useEffect(() => {
    if (!selected_id) return
    const abort = new AbortController()
    request<analysis>(`/api/matches/${data.id}/analysis?player_id=${encodeURIComponent(selected_id)}`, { signal: abort.signal })
      .then((result) => { if (!abort.signal.aborted) set_findings({ id: selected_id, data: result }) })
      .catch((error) => { if (!abort.signal.aborted) set_findings({ id: selected_id, error: error.message }) })
    return () => abort.abort()
  }, [data.id, selected_id])

  function select_player(id: string) {
    localStorage.setItem('cs2viewer_player_id', id)
    set_selected_id(id)
    set_review(null)
  }

  function seek_tick(tick: number) {
    if (!playable) return
    clock.current = clamp(tick, playable.start_tick, playable.end_tick)
    set_display_tick(clock.current)
  }

  function change_round(number: number) {
    if (number < 1 || number > rounds || number === round_number) return
    requested_seek.current = null
    set_review(null)
    set_round_number(number)
  }

  function inspect(mistake: mistake) {
    requested_seek.current = { round: mistake.round, tick: mistake.review_tick }
    set_review(mistake)
    if (mode !== 'radar') set_mode('pov')
    if (mistake.round === round_number && playable) seek_tick(mistake.review_tick)
    else set_round_number(mistake.round)
    set_playing(true)
  }

  useEffect(() => {
    if (!playing || !playable) return
    let last = performance.now()
    let last_ui = 0
    let frame = 0
    function advance(now: number) {
      if (!playable) return
      const limit = review?.round === playable.number && clock.current < review.tick ? review.tick : playable.end_tick
      clock.current = Math.min(limit, clock.current + Math.max(0, Math.min(now - last, 120)) * .001 * data.tickrate * speed)
      last = now
      if (now - last_ui > 48 || clock.current >= limit) {
        last_ui = now
        set_display_tick(clock.current)
      }
      if (clock.current >= limit) {
        if (!review && playable.number < rounds) {
          requested_seek.current = null
          set_round_number(playable.number + 1)
        } else set_playing(false)
        return
      }
      frame = requestAnimationFrame(advance)
    }
    frame = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(frame)
  }, [playing, playable, speed, data.tickrate, review, rounds])

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.target instanceof HTMLElement && event.target.closest('button,a,select,input,textarea')) return
      if (event.code === 'Space') {
        event.preventDefault()
        if (playable) set_playing((playing) => {
          if (!playing && clock.current >= playable.end_tick) clock.current = playable.live_tick
          return !playing
        })
      }
      if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
        if (!playable) return
        event.preventDefault()
        clock.current = clamp(clock.current + data.tickrate * (event.code === 'ArrowLeft' ? -5 : 5), playable.start_tick, playable.end_tick)
        set_display_tick(clock.current)
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [playable, data.tickrate])

  const player = data.players.find((p) => p.id === selected_id)
  const current = playable && sample(playable, display_tick)
  const target = current && current.players.find((state) => state.id === selected_id)
  const view = playable ? { match_data: data, data: playable, mode, player_id: selected_id, tick: clock, review } : null
  const displayed_time = display_tick >= round_info.live_tick
    ? (round_info.plant_tick != null && display_tick >= round_info.plant_tick
      ? round_info.bomb_seconds - (display_tick - round_info.plant_tick) / data.tickrate
      : round_info.duration - (display_tick - round_info.live_tick) / data.tickrate)
    : (round_info.live_tick - display_tick) / data.tickrate

  return <div className="app">
    <Header match_label={map} />
    <main className="workspace">
      <div className="match_heading">
        <div><div className="app_kicker"><Target size={15} /> MATCH REPLAY</div><h1>{map}</h1></div>
        <div className="match_metadata"><span><Clock3 size={15} /> {Math.round(data.tickrate * 100) / 100} tick</span><span><Layers3 size={15} /> {rounds} rounds</span></div>
      </div>
      <div className="workspace_columns">
        <section className="replay_panel" aria-label="Replay viewport and controls">
          <div className="viewport_tools">
            <div className="camera_tabs" role="group" aria-label="Camera mode">
              {modes.map(({ id, name, Icon }) => <button type="button" key={id} aria-pressed={mode === id} disabled={!!review && id === 'free'} onClick={() => set_mode(id)}>
                <Icon size={16} /> <span>{name}</span>
              </button>)}
            </div>
            {review ? <button type="button" className="review_close" onClick={() => { set_review(null); set_playing(false) }}><X size={14} /> Exit review</button>
              : <span className="mode_status"><i /> {mode === 'free' ? 'Free camera' : mode === 'pov' ? 'Player POV' : 'Top-down'}</span>}
          </div>
          <div className="viewport">
            {view ? mode === 'radar' ? <RadarView map={data.map} view={view} /> : <Scene {...view} />
              : <div className="viewport_message">{round_result?.number === round_number && round_result.error
                ? <><CircleAlert size={18} />{round_result.error}</>
                : <><LoaderCircle className="spin" size={18} /> Loading round…</>}</div>}
            <div className="round_hud"><span>ROUND {round_number}</span><strong>{clock_label(displayed_time)}</strong></div>
            {review && <div className="review_overlay"><Focus size={15} /> REVIEW MODE <span>{names[review.code] ?? review.code}</span></div>}
            {mode === 'pov' && target && <div className="player_hud" style={{ '--team': team_color(target.team) } as React.CSSProperties}>
              <b>{player?.name}</b><span>{target.health} HP · {target.armor} ARMOR {target.weapon && '· ' + target.weapon.replace(/^weapon_/, '').replaceAll('_', ' ').toUpperCase()}</span>
            </div>}
          </div>
          <Timeline data={playable} info={round_info} active_tick={display_tick} speed={speed} playing={playing}
            target={selected_id} rate={data.tickrate} mistakes={report?.mistakes} review={review}
            on_play={() => { if (!playing && display_tick >= round_info.end_tick) seek_tick(round_info.live_tick); set_playing(!playing) }}
            on_speed={set_speed} on_seek={seek_tick} on_review={inspect} />
          <div className="round_controls">
            <button type="button" aria-label="Previous round" disabled={round_number <= 1} onClick={() => change_round(round_number - 1)}><ChevronLeft size={19} /></button>
            <div className="round_list" aria-label="Round selection">
              {data.rounds.map((r) => <button type="button" key={r.number} data-team={r.winner} aria-pressed={r.number === round_number} title={`Round ${r.number}`} onClick={() => change_round(r.number)}>{r.number}</button>)}
            </div>
            <button type="button" aria-label="Next round" disabled={round_number >= rounds} onClick={() => change_round(round_number + 1)}><ChevronRight size={19} /></button>
          </div>
        </section>
        <aside className="inspector" aria-label="Error Inspector">
          <div className="inspector_header"><div className="inspector_icon"><ScanLine size={20} /></div><div><h2>Error Inspector</h2><p>TACTICAL ANALYSIS</p></div></div>
          <div className="player_select"><label htmlFor="target_player">Player to analyze</label>
            <select id="target_player" value={selected_id} onChange={(event) => select_player(event.currentTarget.value)}>
              {data.players.map((p) => <option key={p.id} value={p.id}>{p.name} {p.id.startsWith('bot_') ? '(BOT)' : ''}</option>)}
            </select>
            {player && <small>{player.id.startsWith('bot_') ? 'Bot' : player.id}</small>}
          </div>
          <ErrorList report={report} error={findings?.id === selected_id ? findings.error : undefined}
            selected={review} origin={origin} rate={data.tickrate} on_select={inspect} />
        </aside>
      </div>
    </main>
  </div>
}

function ErrorList({ report, error, selected, origin, rate, on_select }: {
  report?: analysis
  error?: string
  selected: mistake | null
  origin: number
  rate: number
  on_select: (mistake: mistake) => void
}) {
  const [filter, set_filter] = useState<'All' | mistake['severity']>('All')
  const list = report?.mistakes ?? []
  const visible = filter === 'All' ? list : list.filter((mistake) => mistake.severity === filter)
  if (error) return <p className="inspector_state"><CircleAlert size={17} /> {error}</p>
  if (!report) return <p className="inspector_state"><LoaderCircle className="spin" size={17} /> Analyzing rounds…</p>
  return <>
    {!report.collision_available && <p className="collision_note"><TriangleAlert size={15} /> Map collision unavailable. Cover and sightline rules are paused.</p>}
    <div className="inspector_filters">
      {(['All', 'Critical', 'Major', 'Minor'] as const).map((item) => <button type="button" key={item} aria-pressed={filter === item} onClick={() => set_filter(item)}>{item}<span>{item === 'All' ? list.length : list.filter((m) => m.severity === item).length}</span></button>)}
    </div>
    <div className="error_list">
      {visible.length === 0 && <p className="inspector_state"><Shield size={17} /> {filter === 'All' ? 'No mistakes met the available rules.' : 'No mistakes at this severity.'}</p>}
      {visible.map((mistake) => <button key={mistake.id} type="button" className="error_card" data-severity={mistake.severity} aria-pressed={selected?.id === mistake.id} onClick={() => on_select(mistake)}>
        <span className="error_meta"><i />{mistake.severity}<time>R{mistake.round} · {clock_label((mistake.tick - origin) / rate)}</time></span>
        <strong>{names[mistake.code] ?? mistake.code}<ChevronRight size={17} /></strong>
        <span className="feedback">{mistake.feedback}</span>
        {selected?.id === mistake.id && <span className="rewind_info"><RotateCcw size={13} /> Replay from {clock_label((mistake.review_tick - origin) / rate)}</span>}
      </button>)}
    </div>
  </>
}

function Timeline({ data, info, speed, active_tick, playing, target, rate, mistakes, review, on_play, on_speed, on_seek, on_review }: {
  data: round_data | null
  info: match['rounds'][number]
  active_tick: number
  speed: number
  playing: boolean
  target: string
  rate: number
  mistakes?: mistake[]
  review: mistake | null
  on_play: () => void
  on_speed: (speed: number) => void
  on_seek: (tick: number) => void
  on_review: (mistake: mistake) => void
}) {
  const markers = useMemo(() => {
    if (!data) return []
    const kills = data.events.filter((e) => e.kind === 'player_death' && e.tick <= info.end_tick).map((e, index) => {
      const kind = e.target === target ? 'Death' : e.actor === target ? 'Kill' : 'Elimination'
      return { key: 'death_' + index, tick: e.tick, label: kind, kind: kind.toLowerCase(), mistake: undefined }
    })
    const errors = (mistakes ?? []).filter((m) => m.round === data.number).map((m) => ({
      key: m.id, tick: m.tick, label: names[m.code] ?? m.code, kind: 'mistake', mistake: m
    }))
    return [...kills, ...errors]
  }, [data, info.end_tick, mistakes, target])
  const span = Math.max(1, info.end_tick - info.start_tick)
  const left = (tick: number) => clamp((tick - info.start_tick) / span * 100, 0, 100)
  return <div className="timeline">
    <div className="transport">
      <button className="play_button" type="button" disabled={!data} onClick={on_play} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button>
      <span className="transport_time">{clock_label((active_tick - info.start_tick) / rate)} <i>/</i> {clock_label(span / rate)}</span>
      <div className="marker_legend"><span data-kind="kill"><i /> Kill</span><span data-kind="death"><i /> Death</span><span data-kind="mistake"><i /> Mistake</span></div>
      <label className="speed_label"><span className="sr-only">Playback speed</span>
        <select value={speed} onChange={(e) => on_speed(Number(e.target.value))}>{[.25, .5, 1, 2, 4, 8].map((s) => <option key={s} value={s}>{s}×</option>)}</select>
      </label>
    </div>
    <div className="timeline_track" style={{ '--progress': `${left(active_tick)}%`, '--freeze': `${left(info.live_tick)}%` } as React.CSSProperties}>
      <div className="timeline_rail"><div /><span /></div>
      {review?.round === info.number && <div className="review_range" style={{ left: `${left(review.review_tick)}%`, width: `${left(review.tick) - left(review.review_tick)}%` }} />}
      <input type="range" min={info.start_tick} max={info.end_tick} step="1" value={Math.round(clamp(active_tick, info.start_tick, info.end_tick))} aria-label="Playback tick"
        aria-valuetext={clock_label((active_tick - info.start_tick) / rate)} disabled={!data} onChange={(event) => on_seek(Number(event.target.value))} />
      <div className="timeline_events">
        {markers.map((m) => <button type="button" title={m.label} aria-label={`${m.label} at ${clock_label((m.tick - info.start_tick) / rate)}`} key={m.key} data-kind={m.kind}
          style={{ left: `${left(m.tick)}%` }} onClick={() => m.mistake ? on_review(m.mistake) : on_seek(m.tick)} />)}
      </div>
    </div>
  </div>
}
