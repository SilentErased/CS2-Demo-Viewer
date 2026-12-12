function room_id(path) {
  return path.match(/\/cs2\/room\/([a-z0-9_-]{1,96})(?:\/|$)/i)?.[1]
}

function cdn_url(raw) {
  if (typeof raw !== 'string' || raw.length > 8192) return null
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        (url.hostname === 'faceit-cdn.net' || url.hostname.endsWith('.faceit-cdn.net'))) return url
  } catch {}
  return null
}

function demo_url(raw) {
  const url = cdn_url(raw)
  return url && /\.dem(?:\.gz|\.zst)?$/i.test(url.pathname) ? url.href : null
}

function response_demo(data, depth = 0) {
  if (depth > 5) return null
  if (typeof data === 'string') return demo_url(data)
  if (!data || typeof data !== 'object') return null
  const fields = Array.isArray(data) ? data : Object.entries(data)
    .filter(([name]) => /^(payload|data|match|results?|items|demos?|(?:demo(?:[_-]?download)?|download|signed)[_-]?(?:urls?|links?)|url|href|link)$/i.test(name))
    .map(([, value]) => value)
  for (const value of fields) {
    const url = response_demo(value, depth + 1)
    if (url) return url
  }
  return null
}
