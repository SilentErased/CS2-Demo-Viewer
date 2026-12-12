importScripts('faceit.js')

const companion = 'http://localhost:38472'
const pending_prefix = 'cs2viewer_pending_'
const opening = new Map()
const submitting = new Map()
const transfers = new Map()
const max_demo_bytes = 1024 * 1024 * 1024

function faceit_sender(sender, id) {
  if (typeof id !== 'string' || !sender.tab || !sender.url) return false
  try {
    const url = new URL(sender.url)
    return url.protocol === 'https:' && ['faceit.com', 'www.faceit.com'].includes(url.hostname) && room_id(url.pathname) === id
  } catch { return false }
}

async function available() {
  try {
    const response = await fetch(companion + '/health', { signal: AbortSignal.timeout(2500) })
    return response.ok && (await response.json()).status === 'ok'
  } catch { return false }
}

async function lookup(id) {
  try {
    const response = await fetch('https://api.faceit.com/match/v2/match/' + encodeURIComponent(id), {
      signal: AbortSignal.timeout(4500), credentials: 'omit'
    })
    if (response.ok) return response_demo(await response.json())
  } catch {}
  return null
}

async function import_request(id, body, type, timeout) {
  const response = await fetch(companion + '/api/import?id=' + encodeURIComponent(id), {
    method: 'POST', headers: { 'Content-Type': type, 'X-CS2-Viewer': '1' },
    body, signal: AbortSignal.timeout(timeout)
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? 'The companion rejected the demo.')
  return data
}

function submit(id, url) {
  if (submitting.has(id)) return submitting.get(id)
  const task = import_request(id, JSON.stringify({ id, demo_url: url }), 'application/json', 6000)
    .finally(() => submitting.delete(id))
  submitting.set(id, task)
  return task
}

function next_upload_status(socket, signal) {
  return new Promise((resolve, reject) => {
    const listener = new AbortController()
    const finish = (callback, result) => {
      listener.abort()
      callback(result)
    }
    const failed = () => finish(reject, new Error('The connection to the companion closed during upload.'))
    const options = { signal: listener.signal }
    socket.addEventListener('close', failed, options)
    socket.addEventListener('error', failed, options)
    signal.addEventListener('abort', failed, options)
    socket.addEventListener('message', (event) => {
      try {
        const state = JSON.parse(event.data)
        if (state.state === 'failed') throw new Error(state.error ?? 'The companion rejected the demo.')
        finish(resolve, state)
      } catch (error) { finish(reject, error) }
    }, options)
    if (signal.aborted || socket.readyState >= WebSocket.CLOSING) failed()
  })
}

async function send_demo(id, body, signal) {
  signal.throwIfAborted()
  const endpoint = new URL('/api/import/' + encodeURIComponent(id) + '/stream', companion)
  endpoint.protocol = 'ws:'
  const socket = new WebSocket(endpoint)
  const reader = body.getReader()
  try {
    const initial = await next_upload_status(socket, signal)
    if (initial.state !== 'receiving') return initial
    let received = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > max_demo_bytes) throw new Error('The demo exceeds 1024 MiB.')
      for (let offset = 0; offset < value.byteLength; offset += 256 * 1024) {
        while (socket.bufferedAmount > 2 * 1024 * 1024 && socket.readyState === WebSocket.OPEN && !signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 12))
        }
        if (socket.readyState !== WebSocket.OPEN || signal.aborted) throw new Error('The demo upload was interrupted.')
        socket.send(value.subarray(offset, offset + 256 * 1024))
      }
    }
    if (socket.readyState !== WebSocket.OPEN) throw new Error('The demo upload was interrupted.')
    const accepted = next_upload_status(socket, signal)
    socket.send('finish')
    return await accepted
  } finally {
    socket.close()
    void reader.cancel().catch(() => {})
  }
}

async function transfer_demo(id, url, transfer, signal) {
  let response
  try {
    response = await fetch(url, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal })
  } catch { throw new Error('Chrome could not reach the FACEIT demo CDN.') }
  if (!response.ok) throw new Error('FACEIT CDN returned HTTP ' + response.status + ' in Chrome.')
  if (!cdn_url(response.url)) throw new Error('FACEIT redirected the download outside its demo CDN.')
  if (Number(response.headers.get('content-length')) > max_demo_bytes) throw new Error('The demo exceeds 1024 MiB.')
  if (!response.body || /text\/html|application\/json/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error('FACEIT returned a web page instead of a demo.')
  }
  transfer.state = 'browser_upload'
  return send_demo(id, response.body, signal)
}

function browser_import(id, url) {
  return start_transfer(id, url, 'browser_download', (transfer, signal) => transfer_demo(id, url, transfer, signal))
}

function start_transfer(id, source, state, send) {
  const previous = transfers.get(id)
  if (previous && previous.source === source) return previous
  if (previous && !previous.finished && previous.state !== 'browser_failed') {
    if (state !== 'local_upload' || previous.state !== 'browser_download') return previous
    previous.cancel()
  }
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10 * 60 * 1000)])
  const transfer = { state, source }
  Object.defineProperty(transfer, 'cancel', { value: () => controller.abort() })
  transfers.set(id, transfer)
  void send(transfer, signal).then(() => {
    transfer.finished = true
  }, (error) => {
    transfer.state = 'browser_failed'
    transfer.error = error.message
  }).finally(() => controller.abort())
  return transfer
}

async function room_download(id) {
  const filename_regex = String.raw`(?i)(^|[/\\])${id}(?:-[a-z0-9_-]+)?(?: \([0-9]+\))?\.dem(?: \([0-9]+\))?(?:\.(?:zst|gz|bz2))?(?:\.crdownload)?$`
  const items = await chrome.downloads.search({ filenameRegex: filename_regex, orderBy: ['-startTime'], limit: 20 })
  return items.find((item) => item.state === 'complete' && item.exists) ??
    items.find((item) => item.state === 'in_progress')
}

function file_url(filename) {
  const path = filename.replaceAll('\\', '/')
  if (path.startsWith('//') || (!path.startsWith('/') && !/^[a-z]:\//i.test(path))) {
    throw new Error('Chrome could not open the downloaded demo from its current folder.')
  }
  const encoded = path.split('/').map((part, index) =>
    index === 0 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part)).join('/')
  return 'file://' + (encoded.startsWith('/') ? encoded : '/' + encoded)
}

async function use_download(id) {
  const item = await room_download(id)
  if (!item) return null
  if (item.state === 'in_progress') return { state: 'native_downloading' }
  if (!await chrome.extension.isAllowedFileSchemeAccess()) return { state: 'download_access' }
  if (item.fileSize > max_demo_bytes) return { state: 'download_failed', error: 'The downloaded demo exceeds 1024 MiB.' }
  return start_transfer(id, item.id, 'local_upload', async (_transfer, signal) => {
    let file
    try {
      file = await fetch(file_url(item.filename), { signal })
      if (!file.ok || !file.body) throw new Error()
    } catch {
      throw new Error('Chrome found the demo in Downloads but could not read the file. Check that it is still on disk.')
    }
    return send_demo(id, file.body, signal)
  })
}

async function open_viewer(id) {
  if (!opening.has(id)) {
    opening.set(id, (async () => {
      const url = companion + '/match/' + encodeURIComponent(id)
      const [tab] = await chrome.tabs.query({ url })
      if (tab?.id != null) {
        await chrome.tabs.update(tab.id, { active: true })
        await chrome.windows.update(tab.windowId, { focused: true })
      } else {
        await chrome.tabs.create({ url })
      }
      transfers.delete(id)
      await chrome.storage.session.remove(pending_prefix + id)
    })().finally(() => opening.delete(id)))
  }
  await opening.get(id)
}

async function current_status(id) {
  try {
    const response = await fetch(companion + '/api/jobs/' + encodeURIComponent(id), { signal: AbortSignal.timeout(4000) })
    if (response.status === 404) return { state: 'missing' }
    const data = await response.json()
    if (!response.ok) return { state: 'failed', error: data.error }
    return data
  } catch { return { state: 'offline' } }
}

async function task_for(id) {
  const key = pending_prefix + id
  const task = (await chrome.storage.session.get(key))[key]
  return task?.expires > Date.now() ? task : null
}

function save_task(task) {
  return chrome.storage.session.set({ [pending_prefix + task.id]: task })
}

function can_use_browser(state) {
  return state.state === 'failed' && (state.retry_in_browser || /FACEIT (?:demo CDN|CDN returned HTTP)/i.test(state.error ?? ''))
}

async function analyze(id, url) {
  if (!await available()) return { state: 'offline' }
  const existing = await current_status(id)
  if (existing.state === 'ready') { await open_viewer(id); return existing }
  const transfer = transfers.get(id)
  if (transfer && !transfer.finished && transfer.state !== 'browser_failed') return transfer
  transfers.delete(id)
  if (['parsing', 'downloading', 'receiving'].includes(existing.state)) return existing
  const saved = await use_download(id)
  if (saved) return saved
  const valid = demo_url(url) ?? await lookup(id)
  await save_task({ id, url: valid, expires: Date.now() + 30 * 60 * 1000 })
  if (!valid) return { state: 'need_download' }
  if (can_use_browser(existing)) return browser_import(id, valid)
  return submit(id, valid)
}

async function status(id, url, native) {
  const previous = await current_status(id)
  if (previous.state === 'ready') { await open_viewer(id); return previous }
  if (previous.state === 'offline') return previous
  const transfer = transfers.get(id)
  if (transfer && !transfer.finished && ['browser_upload', 'local_upload'].includes(transfer.state)) return transfer
  if (['parsing', 'downloading', 'receiving'].includes(previous.state)) return previous
  if (transfer?.finished) return previous
  if (!transfer || typeof transfer.source === 'string') {
    const saved = await use_download(id)
    if (saved) return saved
  } else {
    return { state: 'download_failed', error: transfer.error }
  }
  const task = await task_for(id)
  if (!task) return previous
  const valid = demo_url(url)
  if (native && valid && valid !== task.url) {
    await save_task({ ...task, url: valid })
    if (transfers.get(id)?.state === 'browser_failed') transfers.delete(id)
    if (previous.state === 'missing' || previous.state === 'failed') return browser_import(id, valid)
  }
  if (transfer) return transfer
  if (can_use_browser(previous) && task.url) return browser_import(id, task.url)
  if (valid && (previous.state === 'missing' || (native && previous.state === 'failed'))) {
    await save_task({ ...task, url: valid })
    return browser_import(id, valid)
  }
  if (native && previous.state === 'failed' && !task.url) return { state: 'need_download' }
  return previous
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!faceit_sender(sender, message?.id)) return false
  if (message.type === 'cs2viewer_file_settings') {
    chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id }).then(() => respond(true), () => respond(false))
    return true
  }
  const operation = message.type === 'cs2viewer_analyze' ? analyze : message.type === 'cs2viewer_status' ? status : null
  if (!operation) return false
  operation(message.id, message.url, message.native === true).then(respond, (error) => respond({ state: 'failed', error: error.message }))
  return true
})
