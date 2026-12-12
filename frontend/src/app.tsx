import { useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowRight, CircleHelp, Clapperboard, Database, FileUp, Library, LoaderCircle, Search, Settings, Trash2, UserRound, Video } from 'lucide-react'
import { request, upload, wait_for_import } from './api'
import { StorageSettings } from './storage_settings'
import type { import_status, player } from './types'

type match_result = { score: [number, number]; rosters: [string[], string[]] }
type library_match = { id: string; map: string; rounds: number; imported_at: string; players: player[]; result?: match_result | null }
type steam_identity = { active: string; profiles: player[] }
type view = 'library' | 'profile' | 'showcase' | 'settings'
const personal_key = 'cs2viewer_identity'
const map_label = (map: string) => map.replace(/^de_/, '').replace(/(^|_)([a-z])/g, (_, a, b) => (a ? ' ' : '') + b.toUpperCase())
const navigation = [
  { id: 'library', title: 'Demos', Icon: Library },
  { id: 'profile', title: 'My player', Icon: UserRound },
  { id: 'showcase', title: 'Showcase', Icon: Clapperboard },
  { id: 'settings', title: 'Settings', Icon: Settings }
] as const

function outcome(result: match_result | null | undefined, id: string) {
  if (!result || !id) return null
  const team = result.rosters.findIndex((roster) => roster.includes(id))
  if (team < 0) return null
  const [own, other] = [result.score[team], result.score[1 - team]]
  return { score: [own, other], label: own > other ? 'Win' : own < other ? 'Loss' : 'Draw' }
}

export function App() {
  const picker = useRef<HTMLInputElement>(null)
  const delete_dialog = useRef<HTMLDialogElement>(null)
  const [delete_target, set_delete_target] = useState<library_match | null>(null)
  const [deleting, set_deleting] = useState(false)
  const [delete_error, set_delete_error] = useState('')
  const [notice, set_notice] = useState('')
  const [screen, set_screen] = useState<view>('library')
  const [profile, set_profile] = useState(() => localStorage.getItem(personal_key) ?? '')
  const [draft, set_draft] = useState(profile)
  const [identity, set_identity] = useState<steam_identity>({ active: '', profiles: [] })
  const [matches, set_matches] = useState<library_match[]>([])
  const [total, set_total] = useState(0)
  const [loading, set_loading] = useState(true)
  const [online, set_online] = useState<boolean | null>(null)
  const [query, set_query] = useState('')
  const [only_mine, set_only_mine] = useState(false)
  const [file, set_file] = useState('')
  const [progress, set_progress] = useState<import_status['state'] | 'idle'>('idle')
  const [error, set_error] = useState('')
  const [drag, set_drag] = useState(false)
  const [video, set_video] = useState<boolean | null>(null)
  const busy = progress !== 'idle' && progress !== 'failed'
  const active = useRef(false)

  function load(offset = 0) {
    set_loading(true)
    request<{ matches: library_match[]; total: number }>('/api/matches?offset=' + offset)
      .then((list) => { set_matches((old) => offset ? [...old, ...list.matches] : list.matches); set_total(list.total) })
      .catch((e: Error) => set_error(e.message))
      .finally(() => set_loading(false))
  }

  useEffect(() => {
    load()
    request<{ status: string }>('/health').then((data) => set_online(data.status === 'ok')).catch(() => set_online(false))
    request<steam_identity>('/api/steam/identity').then((data) => {
      set_identity(data)
      if (data.active && !localStorage.getItem(personal_key)) {
        localStorage.setItem(personal_key, data.active)
        set_profile(data.active)
        set_draft(data.active)
      }
    }).catch(() => {})
  }, [])

  useEffect(() => {
    if (screen !== 'showcase') return
    fetch('/showcase.mp4', { method: 'HEAD' }).then((response) => set_video(response.ok && response.status !== 204)).catch(() => set_video(false))
  }, [screen])

  useEffect(() => {
    const pending = matches.filter((match) => match.result === undefined)
    if (!pending.length) return
    const cancel = new AbortController()
    void (async () => {
      for (const match of pending) {
        if (cancel.signal.aborted) return
        try {
          const result = await request<match_result | null>('/api/matches/' + encodeURIComponent(match.id) + '/result', { signal: cancel.signal })
          if (!cancel.signal.aborted) set_matches((old) => old.map((row) => row.id === match.id ? { ...row, result } : row))
        } catch {
          if (!cancel.signal.aborted) set_matches((old) => old.map((row) => row.id === match.id ? { ...row, result: null } : row))
        }
      }
    })()
    return () => cancel.abort()
  }, [matches.length])

  async function import_file(next: File | undefined) {
    if (!next || active.current) return
    set_error('')
    if (!/\.dem(?:\.(?:gz|zst|bz2))?$/i.test(next.name)) {
      set_error('Choose a .dem, .dem.gz, .dem.zst or .dem.bz2 file.')
      return
    }
    active.current = true
    set_file(next.name)
    set_progress('receiving')
    try {
      const job = await upload(next)
      const result = job.state === 'ready' ? job : await wait_for_import(job.id, (state) => set_progress(state.state))
      if (result.state !== 'ready') throw new Error(result.error ?? 'The demo could not be parsed.')
      location.assign('/match/' + encodeURIComponent(result.id))
    } catch (reason) {
      active.current = false
      set_progress('failed')
      set_error(reason instanceof Error ? reason.message : 'The demo could not be imported.')
    }
  }

  function choose_delete(match: library_match) {
    set_delete_error('')
    set_delete_target(match)
    delete_dialog.current?.showModal()
  }

  async function delete_demo() {
    if (!delete_target || deleting) return
    set_deleting(true)
    set_delete_error('')
    try {
      const id = delete_target.id
      const result = await request<{ deleted: boolean; warning?: string }>('/api/matches/' + encodeURIComponent(id), {
        method: 'DELETE', headers: { 'X-CS2-Viewer': '1' }
      })
      if (!result.deleted) throw new Error('Could not remove the saved demo.')
      set_matches((old) => old.filter((match) => match.id !== id))
      set_total((count) => Math.max(0, count - 1))
      let warning = result.warning
      try {
        for (const key of Object.keys(localStorage)) {
          if (key === 'cs2viewer:igl:' + id || key.startsWith('cs2viewer:radar:' + id + ':')) localStorage.removeItem(key)
        }
      } catch { warning = 'Demo removed. Browser storage could not remove its local notes.' }
      delete_dialog.current?.close()
      set_notice(warning ?? 'Saved demo removed.')
    } catch (reason) {
      set_delete_error(reason instanceof Error ? reason.message : 'Could not remove the saved demo.')
    } finally { set_deleting(false) }
  }

  const visible = matches.filter((match) => (!only_mine || match.players.some((p) => p.id === profile)) &&
    (!query || map_label(match.map).toLowerCase().includes(query.toLowerCase()) || match.players.some((p) => p.name.toLowerCase().includes(query.toLowerCase()))))
  const profile_name = identity.profiles.find((entry) => entry.id === profile)?.name || matches.flatMap((match) => match.players).find((p) => p.id === profile)?.name

  return <div className="workspace" onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); set_drag(true) } }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) set_drag(false) }}
    onDrop={(event) => { event.preventDefault(); set_drag(false); void import_file(event.dataTransfer.files[0]); }}>
    <header className="window_bar">
      <a href="/" className="wordmark"><img src="/cs2-logo.svg" alt="" /> CS2 Tactical</a>
      <span className="connection"><i data-online={online === true} /> {online ? 'Companion connected' : online === false ? 'Offline' : 'Connecting'}</span>
    </header>
    <nav className="rail" aria-label="Workspace">
      {navigation.map(({ id, title, Icon }) => <button type="button" key={id} aria-label={title} title={title} aria-pressed={screen === id} onClick={() => set_screen(id)}><Icon size={21} /></button>)}
      <a href="/setup-3d" aria-label="3D setup help" title="3D setup help"><CircleHelp size={21} /></a>
    </nav>
    <main data-drag={drag}>
      <input ref={picker} type="file" accept=".dem,.gz,.zst,.bz2" hidden onChange={(event) => { void import_file(event.target.files?.[0]); event.target.value = '' }} />
      {screen === 'library' && <>
        <div className="page_head"><div><h1>Demo library</h1><p>{total} saved {total === 1 ? 'demo' : 'demos'}{profile_name ? ' · ' + profile_name : ''}</p></div>
          <button className="primary" type="button" disabled={busy} onClick={() => picker.current?.click()}><ArrowDownToLine size={17} /> Import demo</button></div>
        {busy && <p role="status" className="import_notice"><LoaderCircle className="spin" size={16} /> {progress} {file}</p>}
        {drag && <p role="status" className="import_notice"><FileUp size={16} /> Drop to import</p>}
        {!profile && <button className="identity_prompt" type="button" onClick={() => set_screen('profile')}><UserRound size={17} /> Choose your Steam player to see wins and losses <ArrowRight size={15} /></button>}
        {error && <p className="form_error" role="alert">{error}</p>}
        {notice && <p className="import_notice" role="status">{notice}</p>}
        {(total > 0 || loading) && <div className="table_tools"><label className="search"><Search size={16} /><input placeholder="Search maps or players" aria-label="Search maps or players" value={query} onChange={(event) => set_query(event.target.value)} /></label>
          {profile && <label><input type="checkbox" checked={only_mine} onChange={(event) => set_only_mine(event.target.checked)} /> My matches</label>}
        </div>}
        {!total && !loading ? <div className="empty"><Database size={31} /><strong>No demos yet</strong><p>Drop a CS2 demo here or import a file.</p></div> : <div className="table_scroll">
          <table><thead><tr><th>Map</th><th>Score</th><th>Result</th><th>Rounds</th><th>Imported</th><th aria-label="Replay actions" /></tr></thead>
            <tbody>{visible.map((match) => {
              const mine = outcome(match.result, profile)
              const score = mine?.score ?? match.result?.score
              return <tr key={match.id}><td><a className="match_link" href={'/match/' + encodeURIComponent(match.id)}><Video size={16} /> {map_label(match.map)}</a></td>
                <td className="score">{score ? score.join(' : ') : '…'}</td>
                <td><span className="result" data-result={mine?.label}>{mine?.label ?? (match.result ? profile ? 'Not in match' : 'Select player' : '—')}</span></td><td>{match.rounds}</td>
                <td>{new Date(match.imported_at).toLocaleDateString()}</td>
                <td><div className="match_actions">
                  <a className="icon_link" href={'/match/' + encodeURIComponent(match.id)} aria-label={'Review ' + map_label(match.map)}><ArrowRight size={17} /></a>
                  <button className="icon_link delete_match" type="button" title="Delete saved demo" aria-label={'Delete ' + map_label(match.map)} onClick={() => choose_delete(match)}><Trash2 size={16} /></button>
                </div></td></tr>
            })}</tbody></table>
          {visible.length === 0 && <p className="empty_row">{loading ? 'Loading demos…' : 'No matching demos.'}</p>}
        </div>}
        {matches.length < total && <button className="secondary" type="button" disabled={loading} onClick={() => load(matches.length)}>Load more demos</button>}
      </>}
      {screen === 'profile' && <div className="profile"><h1>My player</h1><p>Use a local Steam profile or enter a SteamID64 to label your matches.</p>
        {identity.profiles.length > 0 && <div className="profile_choices">{identity.profiles.map((entry) =>
          <button type="button" className="secondary" key={entry.id} onClick={() => set_draft(entry.id)}><UserRound size={17} /> {entry.name || entry.id}{entry.id === identity.active ? ' · active' : ''}<small>{entry.id}</small></button>)}</div>}
        <form onSubmit={(event) => { event.preventDefault(); if (!/^\d{17}$/.test(draft.trim())) return; const value = draft.trim(); localStorage.setItem(personal_key, value); set_profile(value); set_screen('library') }}>
          <label>SteamID64 <input required value={draft} inputMode="numeric" pattern="[0-9]{17}" onChange={(event) => set_draft(event.target.value)} /></label>
          <button type="submit" className="primary">Save player</button>
        </form>
      </div>}
      {screen === 'settings' && <StorageSettings on_demos_removed={() => load()} />}
      {screen === 'showcase' && <div className="profile"><h1>Showcase</h1>{video
        ? <video controls preload="metadata" src="/showcase.mp4" />
        : <p>{video === null ? 'Checking for video…' : 'Place showcase.mp4 beside the companion to play it here.'}</p>}</div>}
    </main>
    <dialog ref={delete_dialog} aria-labelledby="delete_title" onCancel={(event) => { if (deleting) event.preventDefault() }}>
      <h2 id="delete_title">Delete saved demo?</h2>
      <p>{delete_target ? map_label(delete_target.map) + ' · ' + new Date(delete_target.imported_at).toLocaleString() : ''}</p>
      <p>This removes the parsed replay, saved calls and radar drawings. Your original demo file stays on disk.</p>
      {delete_error && <p role="alert" className="form_error">{delete_error}</p>}
      <div className="confirm_actions">
        <button autoFocus className="secondary" type="button" disabled={deleting} onClick={() => delete_dialog.current?.close()}>Cancel</button>
        <button className="danger" type="button" disabled={deleting} onClick={() => void delete_demo()}>{deleting ? 'Deleting…' : 'Delete demo'}</button>
      </div>
    </dialog>
  </div>
}
