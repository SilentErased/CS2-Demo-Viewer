(() => {
  const demo_urls = new Map()
  const root = document.createElement('div')
  root.className = 'cs2viewer_launcher'
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'CS2Tactics - Watch Demo'
  const status = document.createElement('span')
  status.setAttribute('role', 'status')
  root.append(button, status)
  let attached_id = null
  let placed_below = null

  const match_id = () => room_id(location.pathname)
  const native_words = /^(?:(?:download|watch)\s+(?:the\s+)?demo|(?:смотреть|посмотреть|скачать)\s+демо)$/i

  function native_download() {
    const controls = document.querySelectorAll('button, a, [role="button"]')
    let fallback
    for (const element of controls) {
      if (root.contains(element) || element.matches(':disabled,[aria-disabled="true"]')) continue
      const labels = [element.textContent, element.title, element.getAttribute('aria-label')]
      if (!labels.some((label) => native_words.test(label?.trim() ?? ''))) continue
      if (element.matches('[class*="Finished__Action"]')) return element
      if (!element.getClientRects().length) continue
      fallback ??= element
    }
    return fallback
  }

  function reconcile() {
    const id = match_id()
    if (!id) { root.remove(); attached_id = null; return }
    if (id !== attached_id) {
      attached_id = id
      placed_below = null
      button.disabled = false
      status.replaceChildren()
    }
    if (placed_below?.isConnected && placed_below.nextElementSibling === root) return
    const download = native_download()
    if (download) {
      let anchor = download
      if (anchor.nextElementSibling?.matches('fv-overlay-replay-button-native')) anchor = anchor.nextElementSibling
      root.classList.remove('cs2viewer_fixed')
      root.classList.add('cs2viewer_below_demo')
      if (anchor.nextElementSibling !== root) anchor.insertAdjacentElement('afterend', root)
      placed_below = anchor
      return
    }
    if (root.isConnected) return
    root.classList.remove('cs2viewer_below_demo')
    const scoreboard = document.querySelector('[data-testid*="scoreboard" i], [data-test-id*="scoreboard" i], [id*="scoreboard" i]')
    if (scoreboard) {
      root.classList.remove('cs2viewer_fixed')
      scoreboard.insertAdjacentElement('beforebegin', root)
    }
    else {
      root.classList.add('cs2viewer_fixed')
      document.body.append(root)
    }
  }

  function find_url(id) {
    const download = native_download()
    const direct = demo_url(download?.href)
    if (direct) return direct
    if (demo_urls.has(id)) return demo_urls.get(id)
    for (const link of document.querySelectorAll('a[href*=".dem"]')) {
      const url = demo_url(link.href)
      if (url && new URL(url).pathname.includes(id)) return url
    }
    return null
  }

  window.addEventListener('message', (event) => {
    const message = event.data
    if (event.source === window && event.origin === location.origin && message?.type === 'cs2viewer_demo_url' &&
        message.id === match_id() && demo_url(message.url)) demo_urls.set(message.id, message.url)
  })

  const labels = {
    receiving: 'Sending demo to CS2 Tactical…',
    downloading: 'Downloading demo…',
    native_downloading: 'FACEIT is downloading the demo in Chrome…',
    browser_download: 'Downloading demo through Chrome…',
    browser_upload: 'Sending demo from Chrome…',
    local_upload: 'Importing the demo from Chrome Downloads…',
    parsing: 'Parsing demo…'
  }

  button.addEventListener('click', async (event) => {
    if (!event.isTrusted) return
    const id = match_id()
    if (!id) return
    button.disabled = true
    status.textContent = 'Connecting to companion…'
    let native = false
    let previous_url = null
    let wait_for_native_until = 0
    const poll_until = Date.now() + 30 * 60 * 1000
    try {
      window.postMessage({ type: 'cs2viewer_read_demo' }, location.origin)
      await new Promise((resolve) => setTimeout(resolve, 100))
      let current = await chrome.runtime.sendMessage({ type: 'cs2viewer_analyze', id, url: find_url(id) })
      while (match_id() === id && Date.now() < poll_until) {
        if (current?.state === 'offline') {
          const launch = document.createElement('a')
          launch.href = 'cs2viewer://launch'
          launch.textContent = 'Launch companion'
          status.replaceChildren('Open CS2 Tactical, then try again. ', launch)
          return
        }
        if (current?.state === 'ready') { status.textContent = 'Viewer opened.'; return }
        if (current?.state === 'download_access') {
          const settings = document.createElement('button')
          settings.type = 'button'
          settings.textContent = 'Extension settings'
          settings.addEventListener('click', (event) => {
            if (event.isTrusted) void chrome.runtime.sendMessage({ type: 'cs2viewer_file_settings', id })
          })
          status.replaceChildren('Demo found in Downloads. Turn on “Allow access to file URLs”, then refresh FACEIT and click Watch Demo again. ', settings)
          return
        }
        const download = native_download()
        if (!native && download && ['need_download', 'browser_failed'].includes(current?.state)) {
          native = true
          previous_url = find_url(id)
          wait_for_native_until = Date.now() + 90000
          window.postMessage({ type: 'cs2viewer_watch_demo' }, location.origin)
          await new Promise((resolve) => setTimeout(resolve, 50))
          download.click()
        }
        if (labels[current?.state]) status.textContent = labels[current.state]
        else if (native && Date.now() < wait_for_native_until && ['need_download', 'missing', 'browser_failed'].includes(current?.state)) {
          status.textContent = 'Waiting for FACEIT’s demo. Complete any prompt opened by FACEIT.'
        } else {
          throw new Error(current?.error ?? 'FACEIT has no downloadable demo for this match yet.')
        }
        await new Promise((resolve) => setTimeout(resolve, 1400))
        const url = find_url(id)
        current = await chrome.runtime.sendMessage({ type: 'cs2viewer_status', id, url: native && url === previous_url ? null : url, native })
      }
      if (match_id() === id) throw new Error('The demo import timed out.')
    } catch (error) {
      if (match_id() !== id) return
      const library = document.createElement('a')
      library.href = 'http://localhost:38472/'
      library.target = '_blank'
      library.rel = 'noopener'
      library.textContent = 'Import a downloaded demo'
      status.replaceChildren(error.message + ' ', library)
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
