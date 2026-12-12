import type { MatchHeader } from './types'

export const player_palette = {
  yellow: '#f5cd53',
  purple: '#c78df5',
  green: '#79dc78',
  blue: '#72c9ff',
  orange: '#ffa266',
} as const

export type PlayerColor = keyof typeof player_palette

const legacy_colors: Record<PlayerColor, PlayerColor> = {
  yellow: 'blue',
  purple: 'green',
  green: 'yellow',
  blue: 'orange',
  orange: 'purple',
}

export function recorded_color(color: string | undefined, version: number | undefined): PlayerColor | undefined {
  if (!color || !Object.hasOwn(player_palette, color)) return
  const known = color as PlayerColor
  return version === 2 ? known : legacy_colors[known]
}

export function player_color_name(header: MatchHeader, index: number, round: number): PlayerColor | undefined {
  const color = header.players[index]?.color_by_round?.[round]
  if (color && Object.hasOwn(player_palette, color)) return color as PlayerColor
}

export function player_color(header: MatchHeader, index: number, round: number): string | undefined {
  const color = player_color_name(header, index, round)
  return color ? player_palette[color] : undefined
}

export function side_label(team: number | undefined) {
  return team === 3 ? 'CT' : team === 2 ? 'T' : 'Unknown'
}
