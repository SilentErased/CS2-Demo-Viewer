export type radar_point = [number, number]
export type radar_stroke = { level: number; color: string; arrow?: boolean; points: radar_point[] }

export function read_strokes(key: string): radar_stroke[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

export function write_strokes(key: string, strokes: radar_stroke[]) {
  try { localStorage.setItem(key, JSON.stringify(strokes)) } catch {}
}
