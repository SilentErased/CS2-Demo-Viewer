import type { Pack } from '../pack/types'

type replay_message =
  | { status: 'progress'; loaded: number; total: number; map: string }
  | { status: 'done'; pack: Pack }
  | { status: 'error'; message: string }

export function read_local_pack(
  id: string, progress: (loaded: number, total: number, map: string) => void, signal: AbortSignal
): Promise<Pack> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    const worker = new Worker(new URL('./replay_worker.ts', import.meta.url), { type: 'module' })
    const finish = () => { worker.terminate(); signal.removeEventListener('abort', abort) }
    const abort = () => { finish(); reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = (event) => { finish(); reject(new Error(event.message || 'Replay data failed to load.')) }
    worker.onmessage = ({ data }: MessageEvent<replay_message>) => {
      if (data.status === 'progress') progress(data.loaded, data.total, data.map)
      else {
        finish()
        if (data.status === 'done') resolve(data.pack)
        else reject(new Error(data.message))
      }
    }
    worker.postMessage(id)
  })
}
