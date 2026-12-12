import { create_local_pack } from './replay'

self.onmessage = async ({ data }: MessageEvent<string>) => {
  try {
    const pack = await create_local_pack(data, (loaded, total, map) => self.postMessage({ status: 'progress', loaded, total, map }))
    self.postMessage({ status: 'done', pack })
  } catch (error) {
    self.postMessage({ status: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
