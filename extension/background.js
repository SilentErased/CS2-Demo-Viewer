const companion = 'http://localhost:38472'
const pending_prefix = 'cs2viewer_pending_'
const opening = new Map()
const submitting = new Map()

function faceit_sender(sender, id) {
  if (typeof id !== 'string' || !/^[a-z0-9_-]{1,96}$/i.test(id) || !sender.tab || !sender.url) return false
  try {
    const url = new URL(sender.url)
    return url.protocol === 'https:' && ['faceit.com', 'www.faceit.com'].includes(url.hostname) &&
      url.pathname.match(/\/cs2\/room\/([a-z0-9_-]{1,96})(?:\/|$)/i)?.[1] === id
  } catch { return false }
}

function demo_url(raw) {
  if (typeof raw !== 'string' || raw.length > 8192) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        (url.hostname !== 'faceit-cdn.net' && !url.hostname.endsWith('.faceit-cdn.net')) ||
        !/\.dem(?:\.gz|\.zst)?$/i.test(url.pathname)) return null
    return url.href
  } catch { return null }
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
      signal: AbortSignal.timeout(4500),
      credentials: 'omit'
    })
    if (!response.ok) return null
    const data = await response.json()
    for (const field of [data?.payload, data?.data, data]) {
      for (const name of ['demo_url', 'demo_urls', 'demoURL', 'demoURLs', 'demoUrl', 'demoUrls', 'demos']) {
        const value = field?.[name]
        for (const item of Array.isArray(value) ? value : [value]) {
          const valid = demo_url(item?.url ?? item)
          if (valid) return valid
        }
      }
    }
  } catch {}
  return null
}

function submit(id, url) {
  if (submitting.has(id)) return submitting.get(id)
  const task = (async () => {
    const response = await fetch(companion + '/api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CS2-Viewer': '1' },
      body: JSON.stringify({ id, demo_url: url }),
      signal: AbortSignal.timeout(6000)
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    return data
  })().finally(() => submitting.delete(id))
  submitting.set(id, task)
  return task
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

async function analyze(id, url) {
  if (!await available()) return { state: 'offline' }
  const existing = await current_status(id)
  if (existing.state === 'ready') { await open_viewer(id); return existing }
  if (['parsing', 'downloading', 'receiving'].includes(existing.state)) return { state: 'pending' }
  const valid = demo_url(url) ?? await lookup(id)
  if (!valid) {
    await chrome.storage.session.set({ [pending_prefix + id]: { id, expires: Date.now() + 35000 } })
    return { state: 'need_download' }
  }
  const result = await submit(id, valid)
  if (result.state === 'ready') { await open_viewer(id); return result }
  return { state: 'pending' }
}

async function status(id, url) {
  const previous = await current_status(id)
  if (previous.state === 'ready') await open_viewer(id)
  const valid = demo_url(url)
  if (valid && previous.state === 'missing') return submit(id, valid)
  return previous
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!faceit_sender(sender, message?.id)) return false
  const operation = message.type === 'cs2viewer_analyze' ? analyze : message.type === 'cs2viewer_status' ? status : null
  if (!operation) return false
  operation(message.id, message.url).then(respond, (error) => respond({ state: 'failed', error: error.message }))
  return true
})

chrome.downloads.onCreated.addListener(async (item) => {
  const url = demo_url(item.finalUrl) ?? demo_url(item.url)
  if (!url) return
  const pathname = new URL(url).pathname
  const pending = Object.entries(await chrome.storage.session.get(null))
    .filter(([key, value]) => key.startsWith(pending_prefix) && value.expires >= Date.now())
  const selected = pending.find(([, value]) => pathname.split('/').at(-1)?.startsWith(value.id + '-'))
  if (!selected) return
  try {
    await submit(selected[1].id, url)
    await chrome.downloads.cancel(item.id)
  } catch {}
})
