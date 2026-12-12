import { useEffect, useRef, useState } from 'react'
import { Database, HardDrive, Layers3, Map, Shield, Speaker, Swords, Trash2 } from 'lucide-react'
import { request } from './api'

const sections = [
  { group: 'demos', name: 'Delete all demos', detail: 'Remove all parsed replays and their local IGL calls and radar drawings. Original demo files stay on disk.', Icon: Database },
  { group: 'cache', name: 'Clear match cache', detail: 'Discard calculated score summaries. They are rebuilt when needed.', Icon: HardDrive },
  { group: 'raw', name: 'Clear raw exports', detail: 'Remove the intermediate Source2Viewer files and keep the finished 3D assets.', Icon: Layers3 },
  { group: 'maps', name: 'Clear exported maps', detail: 'Remove exported map models, lighting and collision. Maps will be exported again when opened.', Icon: Map },
  { group: 'players', name: 'Clear player models', detail: 'Remove CT and T models with their first-person arms and animations.', Icon: Shield },
  { group: 'weapons', name: 'Clear weapons', detail: 'Remove exported weapon models and first-person animations.', Icon: Swords },
  { group: 'sounds', name: 'Clear sounds and effects', detail: 'Remove sound banks and effect atlases exported from CS2.', Icon: Speaker }
] as const

type section = typeof sections[number]
type export_timing = {
  map: string
  status: string
  stage?: string
  seconds: number
  at: string
  stages?: { label: string; seconds: number; failed?: boolean }[]
}
type asset_usage = {
  active?: export_timing
  recent: export_timing[]
  maps: { map: string; bytes: number; optimization_seconds?: number }[]
}
type storage_paths = { assets: string; matches: string; asset_usage: asset_usage }
type clear_result = { removed: number; ids?: string[]; warning?: string }

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainder = Math.round((seconds - minutes * 60) * 10) / 10
  if (remainder >= 60) return `${minutes + 1}m 0s`
  return minutes ? `${minutes}m ${remainder}s` : `${remainder}s`
}

function ExportUsage({ usage }: { usage: asset_usage }) {
  return <section className="storage_usage" aria-label="3D export time">
    <h2>3D export time</h2>
    {usage.active && <p role="status">{usage.active.map} · {usage.active.stage} · {duration(usage.active.seconds)} elapsed</p>}
    {!usage.maps.length && !usage.recent.length && !usage.active && <p>Open a demo to prepare its 3D map.</p>}
    {usage.maps.map((map) => <div className="storage_usage_line" key={map.map}>
      <strong>{map.map}</strong><span>{(map.bytes / 1048576).toFixed(1)} MiB
        {map.optimization_seconds != null && ` · Optimized in ${duration(map.optimization_seconds)}`}</span>
    </div>)}
    {usage.recent.map((run) => <details key={run.map}>
      <summary>{run.map} · Last setup {duration(run.seconds)}{run.status === 'error' && ' · Incomplete'} · {new Date(run.at).toLocaleString()}</summary>
      {run.stages?.map((stage, index) => <div className="storage_usage_line" key={index}>
        <span>{stage.label}</span><span>{duration(stage.seconds)}{stage.failed && ' · Failed'}</span>
      </div>)}
    </details>)}
  </section>
}

export function StorageSettings({ on_demos_removed }: { on_demos_removed: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [paths, set_paths] = useState<storage_paths | null>(null)
  const [pending, set_pending] = useState<section | null>(null)
  const [running, set_running] = useState(false)
  const [status, set_status] = useState('')
  const [error, set_error] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    let timer = 0
    async function refresh() {
      try { set_paths(await request<storage_paths>('/api/storage', { signal: controller.signal })) } catch {}
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, 3000)
    }
    void refresh()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [])

  async function clear() {
    if (!pending || running) return
    set_running(true)
    set_error('')
    try {
      const result = await request<clear_result>('/api/storage/clear/' + pending.group, {
        method: 'POST', headers: { 'X-CS2-Viewer': '1' }
      })
      let warning = result.warning
      if (pending.group === 'demos') {
        const ids = new Set(result.ids ?? [])
        try {
          for (const key of Object.keys(localStorage)) {
            const match = /^cs2viewer:(?:igl|radar):([^:]+)(?::.*)?$/.exec(key)
            if (match && ids.has(match[1])) localStorage.removeItem(key)
          }
        } catch { warning = 'Demos cleared. Browser storage could not remove local notes.' }
        on_demos_removed()
      }
      set_status(warning ?? (result.removed ? 'Storage cleared.' : 'There was nothing to clear.'))
      dialog.current?.close()
    } catch (reason) {
      set_error(reason instanceof Error ? reason.message : 'Storage could not be cleared.')
    } finally { set_running(false) }
  }

  return <div className="storage_settings">
    <h1>Storage settings</h1>
    <p>Manage files saved by the companion.</p>
    {paths && <dl className="storage_paths">
      <div><dt>Saved demos</dt><dd>{paths.matches}</dd></div>
      <div><dt>3D assets</dt><dd>{paths.assets}</dd></div>
    </dl>}
    {paths?.asset_usage && <ExportUsage usage={paths.asset_usage} />}
    {status && <p className="import_notice" role="status">{status}</p>}
    <div className="storage_groups">
      {sections.map((item) => <div className="storage_row" key={item.group}>
        <item.Icon size={20} />
        <div><h2>{item.name}</h2><p>{item.detail}</p></div>
        <button type="button" className="secondary" aria-label={item.name} onClick={() => {
          set_status(''); set_error(''); set_pending(item); dialog.current?.showModal()
        }}><Trash2 size={15} /> Clear</button>
      </div>)}
    </div>
    <dialog ref={dialog} aria-labelledby="clear_title" onCancel={(event) => { if (running) event.preventDefault() }}>
      <h2 id="clear_title">{pending?.name}?</h2><p>{pending?.detail}</p>
      {error && <p className="form_error" role="alert">{error}</p>}
      <div className="confirm_actions">
        <button autoFocus type="button" className="secondary" disabled={running} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="danger" disabled={running} onClick={() => void clear()}>{running ? 'Clearing…' : 'Confirm clear'}</button>
      </div>
    </dialog>
  </div>
}
