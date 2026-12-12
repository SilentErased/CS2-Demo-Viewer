import { flight_segments } from './grenade_flight'
import { useMemo, useState } from 'react'
import type { Grenade, Pack } from '../pack/types'
import { player_color, side_label } from '../pack/player_colors'
import { GRENADE_LABEL } from '../sim/timeline'
import { FLAG } from '../pack/types'
import { newPlayerState, playerStateAt } from '../sim/sample'
import { playbackStore, usePlayback } from '../state/store'
import { clear_review, use_local_review } from './review'

const kinds: Record<string, Grenade['kind']> = {
  smokegrenade: 'smoke', flashbang: 'flash', hegrenade: 'he', molotov: 'molotov', incgrenade: 'incendiary', decoy: 'decoy',
}

type throw_entry = {
  round: number
  tick: number
  player: number
  kind: Grenade['kind']
  callout?: string
  flight?: Grenade
}

const cached = new WeakMap<Pack, throw_entry[]>()

export function throws_of(pack: Pack): throw_entry[] {
  const existing = cached.get(pack)
  if (existing) return existing
  const rows: throw_entry[] = []
  const flights = new Map<string, Grenade>()
  for (const flight of pack.grenades) flights.set(`${flight.entity_id}:${flight.start_tick}`, flight)
  const used = new Set<Grenade>()
  let round = 0
  for (const event of pack.events) {
    if (event.kind !== 'utility_throw') continue
    while (round + 1 < pack.header.rounds.length && pack.header.rounds[round + 1].start_tick <= event.tick) round++
    const info = pack.header.rounds[round]
    const player = event.data.user_idx
    const flight = flights.get(`${event.data.entityid}:${event.tick}`)
    const kind = flight?.kind ?? kinds[String(event.data.weapon ?? '').replace(/^weapon_/, '')]
    if (!info || event.tick < info.start_tick || event.tick > info.post_end_tick || !kind ||
        typeof player !== 'number' || !pack.header.players[player]) continue
    if (flight) used.add(flight)
    rows.push({ round, tick: event.tick, player, kind, flight, callout: typeof event.data.callout === 'string' ? event.data.callout : undefined })
  }
  for (const flight of pack.grenades) {
    if (used.has(flight) || !pack.header.players[flight.thrower]) continue
    const round = pack.header.rounds.findIndex((info) => flight.start_tick >= info.start_tick && flight.start_tick <= info.post_end_tick)
    if (round >= 0) rows.push({ round, tick: flight.start_tick, player: flight.thrower, kind: flight.kind, flight })
  }
  rows.sort((a, b) => a.round - b.round || a.tick - b.tick)
  cached.set(pack, rows)
  return rows
}

export function throw_replay_start(start_tick: number, throw_tick: number, rate: number, seconds: number) {
  return Math.max(start_tick, throw_tick - Math.round(rate * seconds))
}

function saved_setup_time() {
  try {
    const value = Number(localStorage.getItem('cs2viewer_lineup_setup_seconds'))
    if ([5, 8, 10].includes(value)) return value
  } catch {}
  return 8
}

function throw_time(pack: Pack, entry: throw_entry) {
  const sec = Math.max(0, Math.floor((entry.tick - pack.header.rounds[entry.round].freeze_end_tick) / pack.header.tick_rate))
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0')
}

function FlightDiagram({ flight, rate }: { flight: Grenade; rate: number }) {
  const source = flight.source_points ?? []
  if (!source.length) return <p>Trajectory samples unavailable. Reimport the demo to capture more positions.</p>
  const xs = source.map((point) => point.x), ys = source.map((point) => point.y)
  const left = Math.min(...xs), bottom = Math.min(...ys)
  const scale = Math.min(288 / Math.max(1, Math.max(...xs) - left), 104 / Math.max(1, Math.max(...ys) - bottom))
  const coord = (point: { x: number; y: number }) => [16 + (point.x - left) * scale, 120 - (point.y - bottom) * scale]
  const from = coord(source[0]), to = coord(source[source.length - 1])
  const segments = flight_segments(flight, rate)
  return <>
    <svg className="lineup_trajectory" viewBox="0 0 320 136" role="img" aria-label="Recorded grenade flight, top view">
      {segments.map((segment, i) => <polyline key={i} fill="none" stroke="#ffd08a" strokeWidth="2"
        points={segment.map((p) => coord(p).join(',')).join(' ')} />)}
      <circle cx={from[0]} cy={from[1]} r="4" fill="#fff" />
      <circle cx={to[0]} cy={to[1]} r="5" fill="#ffd08a" />
    </svg>
    {segments.length > 1 && <p>Gaps in the recorded flight. Reimport older demos for denser sampling.</p>}
    {!!flight.bounces?.length && <p>{flight.bounces.length} recorded bounces</p>}
  </>
}

export function Lineups({ radar_only, on_close }: { radar_only: boolean; on_close: () => void }) {
  const pack = usePlayback((s) => s.pack)
  const current_round = usePlayback((s) => s.round)
  const [round_choice, set_round_choice] = useState(String(current_round))
  const [kind_choice, set_kind_choice] = useState('all')
  const [setup_time, set_setup_time] = useState(saved_setup_time)
  const [player_choice, set_player_choice] = useState('all')
  const [selected, set_selected] = useState<throw_entry | null>(null)
  const rows = useMemo(() => pack ? throws_of(pack) : [], [pack])
  if (!pack) return null
  const shown = rows.filter((row) => (round_choice === 'all' || String(row.round) === round_choice) &&
    (kind_choice === 'all' || row.kind === kind_choice) && (player_choice === 'all' || String(row.player) === player_choice))
  const selected_info = selected && pack.header.rounds[selected.round]
  const track = selected && pack.rounds[selected.round]?.players[selected.player]
  const pose = selected && selected_info && track
    ? playerStateAt(track, selected_info, selected.tick - 1, pack.header, newPlayerState())
    : null

  function open(entry: throw_entry, replay: boolean) {
    if (!pack) return
    clear_review()
    const state = playbackStore.getState()
    const info = pack.header.rounds[entry.round]
    const rate = pack.header.tick_rate
    const release = Math.max(info.start_tick, entry.tick - Math.max(1, pack.header.tick_step))
    use_local_review.setState({ lineup: { round: entry.round, flight: entry.flight, chase: replay && !radar_only } })
    if (replay) {
      state.startReel('lineup', [{
        title: `${pack.header.players[entry.player].name} · ${GRENADE_LABEL[entry.kind]}`,
        round: entry.round, follow: entry.player, radar: radar_only,
        from: throw_replay_start(info.start_tick, entry.tick, rate, setup_time),
        to: Math.min(info.post_end_tick, (entry.flight?.detonate_tick ?? entry.tick + 3 * rate) + rate),
      }], 'continue')
    } else {
      state.pause()
      state.seekRound(entry.round)
      state.setFollow(entry.player, true, { save: false })
      if (!radar_only) state.setCamera('pov')
      state.seekTick(release)
    }
    on_close()
  }

  return <>
    <div className="lineup_filters">
      <label className="local_picker">Round <select value={round_choice} onChange={(event) => { set_round_choice(event.currentTarget.value); set_selected(null) }}>
        <option value="all">All rounds</option>
        {pack.header.rounds.map((round, index) => <option value={index} key={index}>Round {round.number}</option>)}
      </select></label>
      <label className="local_picker">Grenade <select value={kind_choice} onChange={(event) => { set_kind_choice(event.currentTarget.value); set_selected(null) }}>
        <option value="all">All types</option>
        {Object.entries(GRENADE_LABEL).map(([kind, label]) => <option value={kind} key={kind}>{label}</option>)}
      </select></label>
    </div>
    <label className="local_picker">Thrower <select value={player_choice} onChange={(event) => { set_player_choice(event.currentTarget.value); set_selected(null) }}>
      <option value="all">All players</option>
      {pack.header.players.map((player, index) => <option value={index} key={player.steamid}>{player.name}</option>)}
    </select></label>
    {selected && <div className="lineup_details">
      <strong>{GRENADE_LABEL[selected.kind]} · {pack.header.players[selected.player].name}</strong>
      {selected.flight && <FlightDiagram flight={selected.flight} rate={pack.header.tick_rate} />}
      {pose?.present && <p>{Math.round(pose.x)}, {Math.round(pose.y)}, {Math.round(pose.z)} · yaw {pose.yaw.toFixed(1)}° · pitch {pose.pitch.toFixed(1)}°
        {pose.flags & FLAG.airborne ? ' · airborne' : pose.duck > 128 ? ' · crouched' : ''}
      </p>}
      <label className="local_picker">Watch before release
        <select value={setup_time} onChange={(event) => {
          const value = Number(event.currentTarget.value)
          set_setup_time(value)
          try { localStorage.setItem('cs2viewer_lineup_setup_seconds', String(value)) } catch {}
        }}>
          <option value={5}>5 seconds</option><option value={8}>8 seconds</option><option value={10}>10 seconds</option>
        </select>
      </label>
      <div className="lineup_actions">
        <button type="button" onClick={() => open(selected, true)}>Follow grenade</button>
        <button type="button" onClick={() => open(selected, false)}>Freeze before release</button>
      </div>
    </div>}
    <div className="local_incidents">
      {!shown.length && <p>No saved throws for these filters.</p>}
      {shown.map((row, index) => <button key={`${row.round}:${row.tick}:${row.player}:${index}`} type="button" aria-pressed={selected === row} onClick={() => set_selected(row)}>
        <small>R{pack.header.rounds[row.round].number} · {throw_time(pack, row)} · {side_label(pack.header.players[row.player].team_by_round[row.round])}</small>
        <strong>{GRENADE_LABEL[row.kind]} · <span style={{ color: player_color(pack.header, row.player, row.round) }}>{pack.header.players[row.player].name}</span></strong>
        {row.callout && <span>{row.callout.replace(/([a-z])([A-Z])/g, '$1 $2')}</span>}
      </button>)}
    </div>
  </>
}
