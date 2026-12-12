(() => {
  const cache = new Map()
  let watch = null

  function match_request(raw) {
    try {
      const url = new URL(raw, location.origin)
      if (url.protocol !== 'https:' || !['api.faceit.com', location.hostname].includes(url.hostname)) return null
      const id = room_id(location.pathname)
      if (id && url.pathname.split('/').includes(id)) return id
      if (watch && watch.id === id && watch.until > Date.now() && /(?:^|\/)(?:[^/]*[-_])?demos?(?:[-_][^/]*)?(?:\/|$)/i.test(url.pathname)) return id
    } catch {}
    return null
  }

  function relay() {
    const id = room_id(location.pathname)
    if (cache.has(id)) window.postMessage({ type: 'cs2viewer_demo_url', id, url: cache.get(id) }, location.origin)
  }

  function publish(id, data) {
    if (id !== room_id(location.pathname)) return
    const url = response_demo(data)
    if (url) {
      cache.set(id, url)
      relay()
    }
  }

  const native_fetch = window.fetch
  window.fetch = function (...args) {
    const response = native_fetch.apply(this, args)
    const raw = args[0] instanceof Request ? args[0].url : args[0]
    const id = match_request(raw)
    if (id) response.then((result) => {
      if (result.ok && result.headers.get('content-type')?.includes('json')) {
        return result.clone().json().then((data) => publish(id, data))
      }
      publish(id, result.url)
    }).catch(() => {})
    return response
  }

  const native_open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, raw, ...args) {
    const result = native_open.call(this, method, raw, ...args)
    const id = match_request(raw)
    if (id) this.addEventListener('load', () => {
      if (this.status < 200 || this.status >= 300) return
      publish(id, this.responseURL)
      if (!this.getResponseHeader('content-type')?.includes('json')) return
      try { publish(id, this.responseType === 'json' ? this.response : JSON.parse(this.responseText)) } catch {}
    }, { once: true })
    return result
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return
    if (event.data?.type === 'cs2viewer_read_demo') relay()
    if (event.data?.type === 'cs2viewer_watch_demo') {
      watch = { id: room_id(location.pathname), until: Date.now() + 90000 }
    }
  })
})()
