import { useState } from 'react'
import { ArrowUpRight, Bookmark, Coins, Crosshair, PencilRuler } from 'lucide-react'
import { playbackStore, usePlayback } from '../state/store'
import { sampleIndex } from '../sim/sample'
import { side_label } from '../pack/player_colors'

const templates = [
  { title: 'Default / gather info', plan: 'Hold early map control. Call contact, count utility and regroup before committing.' },
  { title: 'Execute together', plan: 'Name the site, smoke assignments and flash timing. First pair enters together; the third player watches the trade.' },
  { title: 'Retake or save', plan: 'Count players, kits, utility and time. Group for a single retake if there is enough time; otherwise call the save early.' },
  { title: 'Low-HP reassignment', plan: 'Let the healthier player take first contact. Reserve a protected angle or utility job for the low-HP player.' }
]

type saved_call = { round: number; tick: number; text: string }

export function Igl({ id, player }: { id: string; player: number }) {
  const pack = usePlayback((state) => state.pack)
  const round = usePlayback((state) => state.round)
  const tick = usePlayback((state) => Math.floor(state.tick / 32) * 32)
  const [side_choice, set_side_choice] = useState('selected')
  const [draft, set_draft] = useState('')
  const key = 'cs2viewer:igl:' + id
  const [notes, set_notes] = useState<saved_call[]>(() => {
    try {
      const rows: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      return Array.isArray(rows) ? rows.filter((item) => item && Number.isInteger(item.round) && Number.isInteger(item.tick) && typeof item.text === 'string') : []
    } catch { return [] }
  })
  const [storage_error, set_storage_error] = useState(false)
  if (!pack) return null
  const side = side_choice === 'selected' ? pack.header.players[player]?.team_by_round[round] : Number(side_choice)
  const buys = pack.economy?.[round] ?? []
  const buy = side === 2 || side === 3 ? buys.find((item) => item.side === side) : buys[0]
  function save(next: saved_call[]) {
    try { localStorage.setItem(key, JSON.stringify(next)); set_notes(next); set_storage_error(false) }
    catch { set_storage_error(true) }
  }
  const info = pack.header.rounds[round]
  const present = info ? sampleIndex(info, tick, pack.header.tick_step).k : 0
  return <div className="igl_panel">
    <h3><Coins size={16} /> Round {info?.number} economy</h3>
    <label className="local_picker">Review side
      <select value={side_choice} onChange={(event) => set_side_choice(event.target.value)}>
        <option value="selected">Selected player's side</option><option value="2">T</option><option value="3">CT</option>
      </select>
    </label>
    {buy ? <>
      <dl className="local_stat_grid">
        <div><dt>{side_label(buy.side)} bought</dt><dd>{buy.actual}</dd></div>
        <div><dt>Suggested</dt><dd>{buy.recommended}</dd></div>
        <div><dt>Assessment</dt><dd>{buy.assessment}</dd></div>
      </dl>
      <p>{buy.rationale}</p><p>Average cash before buy ${buy.average.toLocaleString()}</p>
      <table className="igl_table"><thead><tr><th>Player</th><th>Start</th><th>Spent</th><th>After buy</th><th>Now</th></tr></thead><tbody>
        {buy.players.map((who) => {
          const player = pack.header.players.findIndex((p) => p.steamid === who.id)
          const money = pack.rounds[round]?.players[player]?.money[present]
          return <tr key={who.id}><td>{pack.header.players[player]?.name ?? who.id}</td>
            <td>{who.cash}</td><td>{who.spent}</td><td>{who.remaining}</td><td>{money ?? '—'}</td></tr>
        })}
      </tbody></table>
    </> : <p>Buy data is unavailable for this round.</p>}
    <h3><Crosshair size={16} /> IGL calls</h3>
    <div className="igl_templates">
      {templates.map((template) => <button type="button" key={template.title} onClick={() => set_draft(template.plan)}>{template.title}</button>)}
    </div>
    <label className="local_picker">Call at current tick
      <textarea maxLength={400} rows={3} value={draft} onChange={(event) => set_draft(event.target.value)} />
    </label>
    <button type="button" disabled={!draft.trim() || notes.length >= 150} onClick={() => {
      const state = playbackStore.getState()
      save([...notes, { round: state.round, tick: Math.round(state.tick), text: draft.trim() }])
      set_draft('')
    }}><Bookmark size={14} /> Save call</button>
    {storage_error && <p role="alert">Browser storage could not save this call.</p>}
    <div className="local_incidents">
      {notes.map((note, i) => <div className="igl_note" key={i}>
        <button type="button" onClick={() => {
          const state = playbackStore.getState()
          state.pause(); state.seekRound(note.round); state.seekTick(note.tick)
        }}>R{pack.header.rounds[note.round]?.number} · {note.text}</button>
        <button type="button" aria-label="Delete call" onClick={() => save(notes.filter((_, index) => index !== i))}>×</button>
      </div>)}
    </div>
    <h3><PencilRuler size={16} /> Planning references</h3>
    <div className="igl_links">
      {[['Roundplan', 'https://roundplan.gg/'], ['CS2.app tactics', 'https://www.cs2.app/tactic-directory'], ['CS2 Strat', 'https://www.cs2strat.com/']].map(([title, href]) =>
        <a key={href} href={href} target="_blank" rel="noreferrer">{title}<ArrowUpRight size={12} /></a>)}
    </div>
  </div>
}
