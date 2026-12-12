(() => {
  const match_id = () => location.pathname.match(/\/cs2\/room\/([a-z0-9_-]{1,96})(?:\/|$)/i)?.[1]
  const is_match_request = (raw) => {
    try {
      const url = new URL(raw, location.origin)
      return match_id() && url.protocol === 'https:' &&
        (url.hostname === 'api.faceit.com' || url.hostname === location.hostname) &&
        url.pathname.split('/').includes(match_id())
    } catch {
      return false
    }
  }

  const native_fetch = window.fetch
  window.fetch = function (...args) {
    const response = native_fetch.apply(this, args)
    const raw = args[0] instanceof Request ? args[0].url : args[0]
    if (is_match_request(raw)) {
      response.then((result) => {
        if (result.ok && result.headers.get('content-type')?.includes('json')) {
          result.clone().json().then((data) => publish(data, new URL(raw, location.origin).pathname)).catch(() => {})
        }
      }).catch(() => {})
    }
    return response
  }

  const native_open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, raw, ...args) {
    if (is_match_request(raw)) {
      this.addEventListener('load', () => {
        if (this.status >= 200 && this.status < 300) {
          try {
            const data = this.responseType === 'json' ? this.response : JSON.parse(this.responseText)
            publish(data, new URL(raw, location.origin).pathname)
          } catch {}
        }
      }, { once: true })
    }
    return native_open.call(this, method, raw, ...args)
  }

  const cache = new Map()

  function demo_url(raw) {
    if (typeof raw !== 'string') return null
    try {
      const url = new URL(raw)
      if (url.protocol === 'https:' && (url.hostname === 'faceit-cdn.net' || url.hostname.endsWith('.faceit-cdn.net')) &&
          /\.dem(?:\.gz|\.zst)?$/i.test(url.pathname)) return url.href
    } catch {}
    return null
  }

  function publish(data, pathname) {
    const id = match_id()
    if (!id || !pathname.split('/').includes(id)) return
    const fields = [data, data?.payload, data?.data, data?.payload?.match, data?.data?.match]
    for (const field of fields) {
      for (const name of ['demo_url', 'demo_urls', 'demoURL', 'demoURLs', 'demoUrl', 'demoUrls', 'demos']) {
        const items = Array.isArray(field?.[name]) ? field[name] : [field?.[name]]
        for (const item of items) {
          const url = demo_url(item?.url ?? item)
          if (url) { cache.set(id, url); break }
        }
        if (cache.has(id)) break
      }
      if (cache.has(id)) break
    }
    relay()
  }

  function relay() {
    const id = match_id()
    if (id && cache.has(id)) window.postMessage({ type: 'cs2viewer_demo_url', id, url: cache.get(id) }, location.origin)
  }

  window.addEventListener('message', (event) => {
    if (event.source === window && event.origin === location.origin && event.data?.type === 'cs2viewer_read_demo') relay()
  })
})()
