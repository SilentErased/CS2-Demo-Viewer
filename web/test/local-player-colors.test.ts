import { describe, expect, it } from 'vitest'
import { OutlineMaterials } from '../src/scene/outline'
import { player_palette, recorded_color } from '../src/pack/player_colors'

describe('CS2 local player colors', () => {
  it('corrects stored CS:GO-order colors and preserves corrected inputs', () => {
    const inputs = ['yellow', 'purple', 'green', 'blue', 'orange']
    expect(inputs.map((color) => recorded_color(color, undefined))).toEqual(['blue', 'green', 'yellow', 'orange', 'purple'])
    expect(inputs.map((color) => recorded_color(color, 2))).toEqual(inputs)
    expect(recorded_color('grey', 2)).toBeUndefined()
  })

  it('uses the same assigned color for both outline materials as the radar', () => {
    const outlines = new OutlineMaterials()
    try {
      const color = recorded_color('orange', undefined)!
      expect('#' + outlines.hull(color).color.getHexString()).toBe(player_palette[color])
      expect('#' + outlines.xray(color).color.getHexString()).toBe(player_palette[color])
    } finally { outlines.dispose() }
  })
})
