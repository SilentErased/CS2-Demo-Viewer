import fs from 'node:fs'
import path from 'node:path'
import { Primitive } from '@gltf-transform/core'
import { createIO } from './lib/gltf.mjs'
import { isMain } from './lib/cli.mjs'
import { paths } from './lib/paths.mjs'

export function encode_collision(doc) {
  const root = doc.getRoot()
  const scene = root.getDefaultScene() ?? root.listScenes()[0]
  if (!scene) throw new Error('Collision mesh has no scene.')
  const parts = []
  scene.traverse((node) => {
    const matrix = node.getWorldMatrix()
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      if (primitive.getMode() !== Primitive.Mode.TRIANGLES) throw new Error('Expected collision triangles.')
      const positions = primitive.getAttribute('POSITION')
      if (!positions) throw new Error('Collision primitive has no positions.')
      const indices = primitive.getIndices()
      const count = indices?.getCount() ?? positions.getCount()
      if (count % 3 !== 0) throw new Error('Incomplete collision triangles.')
      parts.push({ matrix, positions, indices, count })
    }
  })
  const vertices = parts.reduce((count, part) => count + part.count, 0)
  if (vertices === 0 || vertices > 15_000_000) throw new Error('Unsupported number of collision triangles.')
  const output = Buffer.allocUnsafe(8 + vertices * 12)
  output.write('TC01', 0)
  output.writeUInt32LE(vertices / 3, 4)
  let offset = 8
  for (const { matrix: m, positions, indices, count } of parts) {
    const index_array = indices?.getArray()
    const position_array = positions.getArray()
    const vertex = [0, 0, 0]
    const normalized = positions.getNormalized()
    for (let i = 0; i < count; i++) {
      const index = index_array ? index_array[i] : i
      const coord = normalized ? positions.getElement(index, vertex) : position_array
      const base = normalized ? 0 : index * 3
      const x = coord[base], y = coord[base + 1], z = coord[base + 2]
      const scene_x = m[0] * x + m[4] * y + m[8] * z + m[12]
      const scene_y = m[1] * x + m[5] * y + m[9] * z + m[13]
      const scene_z = m[2] * x + m[6] * y + m[10] * z + m[14]
      output.writeFloatLE(scene_z / .0254, offset)
      output.writeFloatLE(scene_x / .0254, offset + 4)
      output.writeFloatLE(scene_y / .0254, offset + 8)
      offset += 12
    }
  }
  return output
}

if (isMain(import.meta.url)) {
  const maps = process.argv.slice(2)
  if (!maps.length) throw new Error('Usage: node tools/tactical_collision.mjs de_mirage [map …]')
  const io = await createIO()
  for (const map of maps) {
    const out = paths(map).out
    const doc = await io.read(path.join(out, 'hull.glb'))
    const buffer = encode_collision(doc)
    const output = path.join(out, 'tactical_collision.bin')
    const temp = output + '.' + process.pid + '.tmp'
    fs.writeFileSync(temp, buffer)
    fs.renameSync(temp, output)
    console.log(map + ' · ' + buffer.readUInt32LE(4) + ' collision triangles')
  }
}
