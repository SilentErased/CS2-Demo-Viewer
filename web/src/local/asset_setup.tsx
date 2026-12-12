import { useEffect, useRef, useState } from 'react'

export type asset_state = {
  groups?: { done: number; total: number; label?: string }
  items?: { done: number; total: number; label?: string }
  status: 'missing' | 'building' | 'waiting' | 'ready' | 'error' | 'partial'
  message?: string
  stage?: string
  elapsed_seconds?: number
  viewer_ready?: boolean
  missing?: string[] | null
  missing_weapons?: string[]
}

export function AssetSetup({ id, on_settled }: { id: string; on_settled: (state: asset_state) => void }) {
  const [state, set_state] = useState<asset_state>({ status: 'missing' })
  const [details, set_details] = useState(false)
  const [retry, set_retry] = useState(0)
  const settled = useRef(on_settled)
  useEffect(() => { settled.current = on_settled }, [on_settled])
  useEffect(() => {
    const path = '/api/matches/' + encodeURIComponent(id) + '/3d'
    const controller = new AbortController()
    let timer = 0
    let start = true
    async function update() {
      try {
        const response = await fetch(path + (start && retry ? '?retry=1' : ''), {
          method: start ? 'POST' : 'GET', signal: controller.signal,
          headers: { 'X-CS2-Viewer': '1' }
        })
        if (!response.ok) throw new Error('Could not check the 3D asset export.')
        const next = await response.json() as asset_state
        if (controller.signal.aborted) return
        set_state(next)
        if (next.viewer_ready || next.status === 'error') settled.current(next)
        if (next.status === 'ready' || next.status === 'error' || next.status === 'partial') return
        start = next.status === 'waiting' || next.status === 'missing'
        timer = window.setTimeout(update, 2500)
      } catch (reason) {
        if (!controller.signal.aborted) set_state({ status: 'error', message: String(reason) })
      }
    }
    void update()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [id, retry])
  const count = state.items?.total ? state.items : state.groups
  return <div className="asset_setup">
    <button type="button" aria-expanded={details} onClick={() => set_details(!details)}>
      {state.status === 'partial' ? 'Some 3D assets missing' : state.status === 'error' ? '3D setup needs attention' :
        state.status === 'waiting' ? '3D export queued' : 'Preparing 3D…'}
    </button>
    {state.status === 'building' && <span className="local_top_progress" title={state.stage}>
      <progress aria-label="3D export progress" max={count?.total || 1} value={count?.total ? count.done : undefined} />
      <small>{count?.total ? `${count.done}/${count.total} ${state.items?.total ? 'steps' : 'groups'}` : '3D export'}</small>
    </span>}
    {details && <section className="local_inspector" aria-label="3D asset setup">
      <div className="local_inspector_header"><strong>3D asset setup</strong><button type="button" aria-label="Close setup details" onClick={() => set_details(false)}>×</button></div>
      <p role="status">{state.stage ?? (state.status === 'error' ? 'The 3D export could not finish.' :
        state.status === 'partial' ? '3D is available. Some assets failed to export.' : state.message ?? 'Checking your Steam installation…')}</p>
      {state.status === 'building' && !!state.groups?.total && <p>{state.groups.done}/{state.groups.total} groups processed · {state.groups.total - state.groups.done} left
        {!!state.items?.total && <> · {state.items.label} {state.items.done}/{state.items.total}</>}</p>}
      {state.status === 'building' && <p>{state.viewer_ready ? '3D is ready. Remaining assets continue in the background. ' : ''}Elapsed {Math.floor((state.elapsed_seconds ?? 0) / 60)}m {(state.elapsed_seconds ?? 0) % 60}s. See assets/build.log for detailed output.</p>}
      {(state.status === 'error' || state.status === 'partial') && <>
        {!!state.missing?.length && <p>Missing {state.missing.join(', ')}.</p>}
        {!!state.missing_weapons?.length && <p>Unavailable weapon models: {state.missing_weapons.join(', ')}.</p>}
        <pre className="setup_log">{state.message}</pre>
        <button type="button" onClick={() => { set_state({ status: 'missing' }); set_retry((n) => n + 1) }}>Retry export</button>
        {' '}<a href="/setup-3d" target="_blank" rel="noreferrer">Setup help</a>
      </>}
    </section>}
  </div>
}
