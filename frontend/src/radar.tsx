import { useEffect, useRef } from 'react'
import { bounds, sample, team_color } from './playback'
import type { view_props } from './scene'
import type { vec } from './types'

type section = { name: string; image: string; altitudeMin: number; altitudeMax: number }
type overview = { posX: number; posY: number; scale: number; size: number; sections: section[] }

export function RadarView({ map, view }: { map: string; view: view_props }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const surface = canvas.current
    const context = surface?.getContext('2d')
    if (!surface || !context) return
    const ctrl = new AbortController()
    const prefix = '/map_assets/' + encodeURIComponent(map) + '/'
    let layout: overview | null = null
    const images = new Map<string, HTMLImageElement>()
    fetch(prefix + 'overview.json', { signal: ctrl.signal }).then((response) => {
      if (response.ok) return response.json() as Promise<overview>
      return null
    }).then((value) => {
      if (!value || ctrl.signal.aborted || !Array.isArray(value.sections)) return
      layout = value
      for (const section of value.sections) {
        const image = new Image()
        image.src = prefix + encodeURIComponent(section.image)
        images.set(section.name, image)
      }
    }).catch(() => {})

    const { low, high } = bounds(view.data)
    const span = Math.max(high.x - low.x, high.y - low.y, 1000) * 1.17
    const center = { x: (low.x + high.x) / 2, y: (low.y + high.y) / 2 }
    const traces = new Map<string, vec[]>()
    for (let index = 0; index < view.data.frames.length; index += 8) {
      for (const player of view.data.frames[index].players) {
        if (!player.alive) continue
        if (!traces.has(player.id)) traces.set(player.id, [])
        traces.get(player.id)!.push(player.position)
      }
    }
    let animation = 0
    function draw() {
      const ctx = context!
      const target = surface!
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      const width = target.clientWidth
      const height = target.clientHeight
      if (target.width !== Math.round(width * ratio) || target.height !== Math.round(height * ratio)) {
        target.width = Math.round(width * ratio)
        target.height = Math.round(height * ratio)
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.fillStyle = '#0d161f'
      ctx.fillRect(0, 0, width, height)
      ctx.strokeStyle = '#1c303d'
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let x = width % 32 / 2; x < width; x += 32) { ctx.moveTo(x, 0); ctx.lineTo(x, height) }
      for (let y = height % 32 / 2; y < height; y += 32) { ctx.moveTo(0, y); ctx.lineTo(width, y) }
      ctx.stroke()
      const current = sample(view.data, view.tick.current)
      const selected = current.players.find((player) => player.id === view.player_id)
      const layers = layout?.sections ?? []
      const size = Math.min(width, height) * .94
      const left = (width - size) / 2
      const top = (height - size) / 2
      const active = layers.find((section) => selected && selected.position.z >= section.altitudeMin && selected.position.z < section.altitudeMax) ?? layers[0]
      const image = active && images.get(active.name)
      const radar_ready = !!(image && image.complete && image.naturalWidth && layout)
      const scale = radar_ready ? size / (layout!.scale * layout!.size) : size / span
      const project = (position: vec) => radar_ready
        ? [left + (position.x - layout!.posX) * scale, top + (layout!.posY - position.y) * scale]
        : [width / 2 + (position.x - center.x) * scale, height / 2 + (center.y - position.y) * scale]
      if (radar_ready) {
        ctx.globalAlpha = .9
        ctx.drawImage(image!, left, top, size, size)
        ctx.globalAlpha = 1
      } else {
        ctx.strokeStyle = '#293e4c'
        ctx.lineWidth = 5
        ctx.lineJoin = 'round'
        for (const path of traces.values()) {
          ctx.beginPath()
          path.forEach((position, i) => {
            const [x, y] = project(position)
            if (!i || Math.hypot(position.x - path[i - 1].x, position.y - path[i - 1].y) > 384) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          })
          ctx.stroke()
        }
        ctx.fillStyle = '#9aabbb'
        ctx.font = '700 10px Fira Code, monospace'
        ctx.fillText('POSITION TRACE', 18, height - 19)
      }
      if (active && layers.length > 1) {
        ctx.fillStyle = '#b9c9d4'
        ctx.font = '700 11px Fira Code, monospace'
        ctx.fillText(active.name === 'default' ? 'UPPER LEVEL' : active.name.toUpperCase() + ' LEVEL', 18, height - 19)
      }
      for (const smoke of current.smokes ?? []) {
        const [x, y] = project(smoke.position)
        ctx.fillStyle = '#bdc8d26b'
        ctx.beginPath()
        ctx.arc(x, y, Math.max(5, 144 * scale), 0, Math.PI * 2)
        ctx.fill()
      }
      for (const player of current.players) {
        const highlight = view.review?.related_ids.includes(player.id)
        if (!player.alive) continue
        const [x, y] = project(player.position)
        if (highlight && selected) {
          const [from_x, from_y] = project(selected.position)
          ctx.strokeStyle = '#ffd881c0'
          ctx.lineWidth = 1.5
          ctx.setLineDash([6, 4])
          ctx.beginPath()
          ctx.moveTo(from_x, from_y)
          ctx.lineTo(x, y)
          ctx.stroke()
          ctx.setLineDash([])
        }
        const angle = -player.yaw * Math.PI / 180
        ctx.save()
        ctx.translate(x, y)
        if (active && (player.position.z < active.altitudeMin || player.position.z >= active.altitudeMax)) ctx.globalAlpha = .48
        ctx.fillStyle = team_color(player.team)
        ctx.strokeStyle = highlight || selected?.id === player.id ? '#fff1bb' : '#121a21'
        ctx.lineWidth = highlight ? 2.5 : 1.5
        ctx.beginPath()
        ctx.arc(0, 0, highlight || selected?.id === player.id ? 7 : 5, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        ctx.strokeStyle = ctx.fillStyle
        ctx.beginPath()
        ctx.moveTo(Math.cos(angle) * 7, Math.sin(angle) * 7)
        ctx.lineTo(Math.cos(angle) * 13, Math.sin(angle) * 13)
        ctx.stroke()
        const name = view.match_data.players.find((person) => person.id === player.id)?.name
        if ((highlight || selected?.id === player.id) && name) {
          ctx.font = '700 11px Fira Code, monospace'
          ctx.fillStyle = '#f0f2f5'
          ctx.fillText(name, 10, -8)
        }
        ctx.restore()
      }
      animation = requestAnimationFrame(draw)
    }
    animation = requestAnimationFrame(draw)
    return () => { ctrl.abort(); cancelAnimationFrame(animation) }
  }, [map, view.data, view.match_data, view.player_id, view.review, view.tick])
  return <canvas className="radar_canvas" ref={canvas} aria-label="Top-down replay positions and sightlines" />
}
