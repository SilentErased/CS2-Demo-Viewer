(() => {
  const demo_urls = new Map()
  const root = document.createElement('div')
  root.className = 'cs2viewer_launcher'
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Analyze in 3D Viewer'
  const status = document.createElement('span')
  status.setAttribute('role', 'status')
  root.append(button, status)
  let attached_id = null

  const match_id = () => location.pathname.match(/\/cs2\/room\/([a-z0-9_-]{1,96})(?:\/|$)/i)?.[1]

  function native_download() {
    const controls = document.querySelectorAll('button, a, [role="button"]')
    return [...controls].find((element) => {
      if (root.contains(element) || element.matches(':disabled,[aria-disabled="true"]')) return false
      const words = [element.textContent, element.title, element.getAttribute('aria-label')].join(' ').trim()
      return /\b(?:download|watch)\s+(?:the\s+)?demo\b/i.test(words)
    })
  }

  function reconcile() {
    const id = match_id()
    if (!id) { root.remove(); attached_id = null; return }
    if (id !== attached_id) {
      attached_id = id
      button.disabled = false
      status.replaceChildren()
    }
    if (root.isConnected && !root.classList.contains('cs2viewer_fixed')) return
    const download = native_download()
    const scoreboard = document.querySelector('[data-testid*="scoreboard" i], [data-test-id*="scoreboard" i], [id*="scoreboard" i]')
    const score_tab = [...document.querySelectorAll('[role="tab"], nav a')].find((element) => /^(scoreboard|overview)$/i.test(element.textContent.trim()))
    const anchor = download ?? scoreboard ?? score_tab?.parentElement
    if (anchor?.parentElement) {
      root.classList.remove('cs2viewer_fixed')
      anchor.insertAdjacentElement('afterend', root)
    } else if (!root.isConnected) {
      root.classList.add('cs2viewer_fixed')
      document.body.append(root)
    }
  }

  function find_url(id) {
    for (const link of document.querySelectorAll('a[href]')) {
      try {
        const url = new URL(link.href)
        if (url.protocol === 'https:' && (url.hostname === 'faceit-cdn.net' || url.hostname.endsWith('.faceit-cdn.net')) &&
            /\.dem(?:\.gz|\.zst)?$/i.test(url.pathname) && (url.pathname.includes(id) || link === native_download())) return url.href
      } catch {}
    }
    return demo_urls.get(id)
  }

  window.addEventListener('message', (event) => {
    const message = event.data
    if (event.source === window && event.origin === location.origin && message?.type === 'cs2viewer_demo_url' &&
        message.id === match_id() && typeof message.url === 'string' && message.url.length < 8192) demo_urls.set(message.id, message.url)
  })

  button.addEventListener('click', async () => {
    const id = match_id()
    if (!id) return
    button.disabled = true
    status.textContent = 'Connecting to companion…'
    try {
      window.postMessage({ type: 'cs2viewer_read_demo' }, location.origin)
      await new Promise((resolve) => setTimeout(resolve, 120))
      const reply = await chrome.runtime.sendMessage({ type: 'cs2viewer_analyze', id, url: find_url(id) })
      if (match_id() !== id) return
      if (reply?.state === 'offline') {
        const launch = document.createElement('a')
        launch.href = 'cs2viewer://launch'
        launch.textContent = 'Launch companion'
        status.replaceChildren('Open the CS2 Viewer companion, then try again. ', launch)
      } else if (reply?.state === 'ready') {
        status.textContent = 'Viewer opened.'
      } else if (reply?.state === 'pending') {
        status.textContent = 'Importing demo…'
        const expire = Date.now() + 25 * 60 * 1000
        while (Date.now() < expire && match_id() === id) {
          await new Promise((resolve) => setTimeout(resolve, 1500))
          const current = await chrome.runtime.sendMessage({ type: 'cs2viewer_status', id })
          if (current?.state === 'ready') { status.textContent = 'Viewer opened.'; return }
          if (current?.state === 'failed' || current?.state === 'offline') throw new Error(current.error ?? 'The companion is offline.')
          status.textContent = current?.state === 'downloading' ? 'Downloading demo…' : 'Parsing demo…'
        }
        if (match_id() === id) throw new Error('Import timed out.')
      } else if (reply?.state === 'need_download' && native_download()) {
        native_download().click()
        status.textContent = 'Waiting for FACEIT’s demo download…'
        for (let attempt = 0; attempt < 30 && match_id() === id; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 1000))
          const url = find_url(id)
          const current = await chrome.runtime.sendMessage({ type: 'cs2viewer_status', id, url })
          if (current?.state === 'ready') { status.textContent = 'Viewer opened.'; return }
          if (current?.state === 'failed') throw new Error(current.error)
          if (['receiving', 'downloading', 'parsing'].includes(current?.state)) {
            let next = current
            while (match_id() === id && !['ready', 'offline', 'failed'].includes(next?.state)) {
              status.textContent = next?.state === 'downloading' ? 'Downloading demo…' : 'Parsing demo…'
              await new Promise((resolve) => setTimeout(resolve, 1500))
              next = await chrome.runtime.sendMessage({ type: 'cs2viewer_status', id })
            }
            if (next?.state === 'ready') { status.textContent = 'Viewer opened.'; return }
            throw new Error(next?.error ?? 'The companion is offline.')
          }
        }
        if (match_id() === id) throw new Error('No demo URL was found. Download the demo in FACEIT and import the file in the companion.')
      } else {
        throw new Error(reply?.error ?? 'FACEIT has no downloadable demo for this match yet.')
      }
    } catch (error) {
      if (match_id() === id) status.textContent = error.message
    } finally {
      if (match_id() === id) button.disabled = false
    }
  })

  let scheduled = false
  new MutationObserver(() => {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(() => { scheduled = false; reconcile() })
  }).observe(document.documentElement, { childList: true, subtree: true })

  window.addEventListener('popstate', reconcile)
  reconcile()
})()
