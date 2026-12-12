import { useEffect, useMemo, useRef, useState } from 'react'
import type { Pack, RecordedVoicePacket } from '../pack/types'
import { playbackStore, usePlayback } from '../state/store'

type voice_filter = 'all' | 'team' | 'opponents'
type clip = { player: number; team: number; at: number; buffer: AudioBuffer }
type speaker = { player: number; team: number }
const sample_rate = 48000
const empty_speakers: speaker[] = []

function packet_duration(data: Uint8Array) {
  const config = data[0] >> 3
  const count_code = data[0] & 3
  const frames = count_code === 0 ? 1 : count_code === 3 ? (data[1] ?? 0) & 63 : 2
  const frame_time = config >= 16 ? [2500, 5000, 10000, 20000][config & 3] :
    config >= 12 ? [10000, 20000][config & 1] : [10000, 20000, 40000, 60000][config & 3]
  return frames * frame_time
}

type chunk = { timestamp: number; duration: number; data: Uint8Array<ArrayBuffer> }
type pcm_frame = { start: number; pcm: Float32Array<ArrayBuffer> }

async function decode_group(group: chunk[], signal: AbortSignal): Promise<pcm_frame[]> {
  if (signal.aborted) return []
  const frames: pcm_frame[] = []
  let decode_error = false
  const decoder = new AudioDecoder({
    output: (audio) => {
      try {
        const pcm = new Float32Array(audio.numberOfFrames)
        audio.copyTo(pcm, { planeIndex: 0, format: 'f32-planar' })
        frames.push({ start: Math.round(audio.timestamp * sample_rate / 1e6), pcm })
      } finally { audio.close() }
    },
    error: () => { decode_error = true }
  })
  const close = () => { if (decoder.state !== 'closed') decoder.close() }
  signal.addEventListener('abort', close, { once: true })
  try {
    decoder.configure({ codec: 'opus', sampleRate: sample_rate, numberOfChannels: 1 })
    for (const frame of group) decoder.decode(new EncodedAudioChunk({ type: 'key', ...frame }))
    await decoder.flush()
  } catch {
    decode_error = true
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
  if (signal.aborted) return []
  if (decode_error && group.length > 1) {
    if (frames.length) {
      const last = frames[frames.length - 1].start
      const failed = group.findIndex((item) => Math.round(item.timestamp * sample_rate / 1e6) > last)
      if (failed >= 0) return [...frames, ...await decode_group(group.slice(failed + 1), signal)]
    } else {
      const middle = Math.floor(group.length / 2)
      return [...await decode_group(group.slice(0, middle), signal), ...await decode_group(group.slice(middle), signal)]
    }
  }
  return frames
}

function assemble(results: clip[], player: number, team: number, frames: pcm_frame[]) {
  let first = 0
  while (first < frames.length) {
    const start = frames[first].start
    let end = start + frames[first].pcm.length
    let i = first + 1
    while (i < frames.length && frames[i].start - end <= sample_rate * .075 && frames[i].start - start < sample_rate * 4) {
      end = Math.max(end, frames[i].start + frames[i].pcm.length)
      i++
    }
    const buffer = new AudioBuffer({ numberOfChannels: 1, length: end - start, sampleRate: sample_rate })
    const output = buffer.getChannelData(0)
    for (; first < i; first++) output.set(frames[first].pcm, frames[first].start - start)
    const active = output.some((value) => Math.abs(value) >= .0005)
    if (active) results.push({ player, team, at: start / sample_rate, buffer })
  }
}

async function voice_clips(
  pack: Pack, round: number, packets: RecordedVoicePacket[], signal: AbortSignal, report: (done: number) => void
): Promise<clip[]> {
  const by_player = new Map<number, RecordedVoicePacket[]>()
  for (const packet of packets) {
    let group = by_player.get(packet.player)
    if (!group) { group = []; by_player.set(packet.player, group) }
    group.push(packet)
  }
  const clips: clip[] = []
  const queue = [...by_player]
  let cursor = 0
  let done = 0
  let notified = 0
  const progress = (count: number) => {
    done += count
    const now = performance.now()
    if (!signal.aborted && (now - notified >= 90 || done === packets.length)) {
      notified = now
      report(done)
    }
  }
  async function decode_speaker(player: number, packets: RecordedVoicePacket[]) {
    const ordered = packets.sort((a, b) => a.tick - b.tick)
    let group: chunk[] = []
    let team = 0
    let next = 0
    async function flush() {
      if (!group.length) return
      const batch = group
      group = []
      assemble(clips, player, team, await decode_group(batch, signal))
      progress(batch.length)
    }
    for (const packet of ordered) {
      if (signal.aborted) return
      let data: Uint8Array<ArrayBuffer>
      try { data = Uint8Array.from(atob(packet.opus), (value) => value.charCodeAt(0)) } catch { progress(1); continue }
      if (!data.length) { progress(1); continue }
      const duration = packet_duration(data)
      if (duration <= 0 || duration > 120000) { progress(1); continue }
      const timestamp = Math.max(next, Math.round(packet.tick / pack.header.tick_rate * 1e6))
      const side = packet.team || pack.header.players[player]?.team_by_round[round] || 0
      if (group.length && (group.length >= 128 || timestamp - next > 250000 || team !== side)) {
        await flush()
        if (signal.aborted) return
      }
      team = side
      next = timestamp + duration
      group.push({ timestamp, duration, data })
    }
    await flush()
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (!signal.aborted && cursor < queue.length) {
      const [player, rows] = queue[cursor++]
      await decode_speaker(player, rows)
    }
  }))
  return clips.sort((a, b) => a.at - b.at)
}

const voice_cache = new WeakMap<Pack, Map<number, clip[]>>()

function use_voice_audio(pack: Pack | null, enabled: boolean, prepare: boolean, target: number, filter: voice_filter, muted: ReadonlySet<number>, audio: AudioContext | null, gain_level: number) {
  const round = usePlayback((s) => s.round)
  const [audio_state, set_audio_state] = useState(audio?.state)
  const [progress, set_progress] = useState<{ round: number; done: number }>()
  const [play_error, set_play_error] = useState('')
  const gain = useRef<GainNode>(null)
  useEffect(() => {
    if (!audio) return
    const node = audio.createGain()
    node.connect(audio.destination)
    gain.current = node
    return () => { gain.current = null; node.disconnect() }
  }, [audio])
  useEffect(() => { if (gain.current) gain.current.gain.value = gain_level }, [audio, gain_level])
  const [speaking, set_speaking] = useState<speaker[]>(empty_speakers)
  const [clips, set_clips] = useState<{ round: number; pack: Pack; data: clip[] }>()
  const round_clips = clips?.round === round && clips.pack === pack ? clips.data : undefined
  const packets = pack?.voice?.rounds[round]
  useEffect(() => {
    if (!audio) return
    const state = () => set_audio_state(audio.state)
    state()
    audio.addEventListener('statechange', state)
    return () => audio.removeEventListener('statechange', state)
  }, [audio])
  useEffect(() => {
    if (!pack || !prepare || typeof AudioDecoder === 'undefined' || typeof EncodedAudioChunk === 'undefined') return
    const abort = new AbortController()
    set_play_error('')
    set_progress({ round, done: 0 })
    let rounds = voice_cache.get(pack)
    if (!rounds) { rounds = new Map(); voice_cache.set(pack, rounds) }
    const cached = rounds.get(round)
    if (cached) {
      rounds.delete(round)
      rounds.set(round, cached)
      set_clips({ round, pack, data: cached })
      if (packets?.length && !cached.length) set_play_error('No playable speech was decoded in this round.')
      return
    }
    const cache = rounds
    voice_clips(pack, round, packets ?? [], abort.signal, (done) => set_progress({ round, done })).then((data) => {
      if (abort.signal.aborted) return
      cache.set(round, data)
      if (cache.size > 3) cache.delete(cache.keys().next().value!)
      set_clips({ round, pack, data })
      if (packets?.length && !data.length) set_play_error('No playable speech was decoded in this round.')
    }).catch((error) => { if (!abort.signal.aborted) set_play_error(error.message) })
    return () => abort.abort()
  }, [pack, round, packets, prepare])

  useEffect(() => {
    if (!audio || !pack || !enabled || !round_clips?.length) return
    const active = new Set<AudioBufferSourceNode>()
    const rate = pack.header.tick_rate
    const team = pack.header.players[target]?.team_by_round[round]
    const permitted = round_clips.filter((item) => !muted.has(item.player) &&
      (filter === 'all' || (item.team === 2 || item.team === 3) && (team === 2 || team === 3) &&
        (filter === 'team' ? item.team === team : item.team !== team)))
    let cursor = 0
    let anchor = 0
    let audio_at = 0
    let speed = 0
    let latest = ''
    function publish(entries: speaker[]) {
      const key = entries.map((entry) => `${entry.player}-${entry.team}`).join(',')
      if (latest === key) return
      latest = key
      set_speaking(entries.length ? entries : empty_speakers)
    }
    function stop() {
      for (const node of active) node.stop()
      active.clear()
      speed = 0
      publish(empty_speakers)
    }
    function update() {
      if (!audio) return
      const playback = playbackStore.getState()
      if (!playback.playing || playback.round !== round || playback.pack !== pack || audio.state !== 'running' || document.hidden) {
        if (speed) stop()
        return
      }
      const now = audio.currentTime
      const time = playback.tick / rate
      if (speed !== playback.speed || Math.abs(anchor + (now - audio_at) * speed - time) > .27 * playback.speed) {
        stop()
        anchor = time
        audio_at = now
        speed = playback.speed
        cursor = permitted.findIndex((item) => item.at + item.buffer.duration > time)
        if (cursor < 0) cursor = permitted.length
      }
      while (cursor < permitted.length && permitted[cursor].at <= time + .24 * speed) {
        const item = permitted[cursor++]
        const offset = Math.max(0, time - item.at)
        if (offset >= item.buffer.duration) continue
        const node = audio.createBufferSource()
        node.buffer = item.buffer
        node.playbackRate.value = speed
        node.connect(gain.current ?? audio.destination)
        active.add(node)
        node.onended = () => { active.delete(node); node.disconnect() }
        node.start(now + Math.max(0, (item.at - time) / speed), offset)
      }
      const speakers = new Map<number, speaker>()
      for (const item of permitted) {
        if (item.at > time) break
        if (time < item.at + item.buffer.duration) speakers.set(item.player, { player: item.player, team: item.team })
      }
      publish([...speakers.values()])
    }
    update()
    const interval = window.setInterval(update, 50)
    const unsub = playbackStore.subscribe((next, previous) => {
      if (next.playing !== previous.playing || next.round !== previous.round || next.speed !== previous.speed ||
          Math.abs(next.tick - previous.tick) > rate * .3) {
        stop()
        update()
      }
    })
    const reconnect = () => { if (!document.hidden && audio.state !== 'closed') void audio.resume().catch(() => {}) }
    const visibility = () => { if (document.hidden) stop(); else reconnect() }
    window.addEventListener('pointerdown', reconnect)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      unsub()
      window.clearInterval(interval)
      window.removeEventListener('pointerdown', reconnect)
      document.removeEventListener('visibilitychange', visibility)
      stop()
    }
  }, [audio, pack, round, enabled, round_clips, target, filter, muted])
  const total = packets?.length ?? 0
  const done = progress?.round === round ? progress.done : 0
  return { audio_state, play_error, speaking: enabled ? speaking : empty_speakers,
    loading: Boolean(prepare && total && !round_clips && !play_error && typeof AudioDecoder !== 'undefined'),
    progress: { done, total } }
}

export function use_voice(pack: Pack | null, target: number, gain_level: number, opened: boolean) {
  const [enabled, set_enabled] = useState(false)
  const [audio, set_audio] = useState<AudioContext | null>(null)
  const audio_ref = useRef<AudioContext>(null)
  const [filter, set_filter] = useState<voice_filter>('all')
  const [muted, set_muted] = useState<ReadonlySet<number>>(new Set())
  const [error, set_error] = useState('')
  const playback = use_voice_audio(pack, enabled, enabled || opened, target, target < 0 ? 'all' : filter, muted, audio, gain_level)
  useEffect(() => () => { void audio_ref.current?.close().catch(() => {}) }, [])
  const speakers = useMemo(() => [...new Set(pack?.voice?.rounds.flatMap((round) => round.map((packet) => packet.player)) ?? [])].sort((a, b) => a - b), [pack])
  const supported = typeof AudioDecoder !== 'undefined' && typeof EncodedAudioChunk !== 'undefined'
  return {
    enabled, supported, speakers, filter, set_filter, muted, ...playback, message: error || playback.play_error,
    resume: () => { void audio_ref.current?.resume().catch((reason) => set_error(String(reason))) },
    toggle: async () => {
      if (enabled) { set_enabled(false); return }
      try {
        const context = audio_ref.current ?? new AudioContext()
        audio_ref.current = context
        await context.resume()
        set_audio(context)
        set_enabled(true)
        set_error('')
      } catch (reason) { set_error(String(reason)) }
    },
    mute: (player: number) => set_muted((old) => {
      const next = new Set(old)
      if (next.has(player)) next.delete(player)
      else next.add(player)
      return next
    }),
  }
}
