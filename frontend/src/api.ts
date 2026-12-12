import type { import_status } from './types'

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options)
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new Error(data?.error ?? `Request failed (HTTP ${response.status}).`)
  }
  return response.json() as Promise<T>
}

export async function upload(file: File) {
  return request<import_status>('/api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-CS2-Viewer': '1' },
    body: file
  })
}

export async function wait_for_import(id: string, update: (state: import_status) => void) {
  const path = '/api/jobs/' + encodeURIComponent(id)
  const endpoint = new URL(path + '/ws', location.href)
  endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const terminal = (state: import_status) => state.state === 'ready' || state.state === 'failed'
  const stopped = await new Promise<import_status | null>((resolve) => {
    const socket = new WebSocket(endpoint)
    const timer = window.setTimeout(() => { socket.close(); resolve(null) }, 25 * 60 * 1000)
    socket.addEventListener('message', (event) => {
      const state = JSON.parse(event.data) as import_status
      update(state)
      if (terminal(state)) { resolve(state); socket.close() }
    })
    socket.addEventListener('close', () => { window.clearTimeout(timer); resolve(null) })
    socket.addEventListener('error', () => { window.clearTimeout(timer); resolve(null) })
  })
  if (stopped) return stopped
  const until = Date.now() + 25 * 60 * 1000
  while (Date.now() < until) {
    const state = await request<import_status>(path)
    update(state)
    if (terminal(state)) return state
    await new Promise((resolve) => window.setTimeout(resolve, 1200))
  }
  throw new Error('The demo import timed out.')
}
