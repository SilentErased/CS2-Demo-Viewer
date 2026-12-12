import fs from 'node:fs'
import path from 'node:path'
import { paths, assetsDir } from './lib/paths.mjs'
import { kindOf } from './lib/kinds.mjs'
import { collision_ready, local_geometry_ready } from './lib/local_map.mjs'

const [name, , option] = process.argv.slice(2)
const kind = kindOf(name)
const dir = kind ? path.join(assetsDir(), name) : paths(name).out
const entry = (data, file) => {
  if (typeof file !== 'string' || !/^[\w.-]+$/.test(file) || !Number.isInteger(data?.bytes) || data.bytes <= 0) return false
  try {
    const disk = fs.statSync(path.join(dir, file))
    return disk.isFile() && disk.size === data.bytes
  } catch { return false }
}
const table = (record, extension) => !!record && Object.keys(record).length > 0 &&
  Object.entries(record).every(([key, value]) => entry(value, key + extension))
let ready = false
try {
  if (!kind && option === '--geometry') process.exit(local_geometry_ready(paths(name)) ? 0 : 1)
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  if (data.schema !== 1 || typeof data.cs2Build !== 'string' || !data.cs2Build) process.exit(1)
  switch (name) {
    case 'players':
      ready = ['ct', 't'].every((side) => entry(data[side], side + '.glb') &&
        (!data[side].lo || entry(data[side].lo, data[side].lo.file)))
      break
    case 'weapons':
      ready = table(data.weapons, '.glb') && !(process.env.CS2VIEWER_REPAIR === '1' && data.missing?.length)
      break
    case 'viewmodels':
      ready = table(data.weapons, '.glb') && ['ct', 't'].every((side) => entry(data.arms?.[side], 'arms_' + side + '.glb'))
      break
    case 'effects':
      ready = !!data.atlases && Object.values(data.atlases).length > 0 &&
        Object.values(data.atlases).every((item) => entry(item, item.file))
      break
    case 'sounds':
      ready = table(data.banks, '.webm') && Object.keys(data.sounds ?? {}).length > 0
      break
    default:
      ready = data.map === name && ['world.glb', 'hull.glb', 'radar.png', 'overview.json']
        .every((file) => entry(data.files?.[file], file)) &&
        Object.entries(data.files ?? {}).every(([file, item]) => entry(item, file))
      if (ready && option !== '--without-collision') ready = collision_ready(dir)
  }
} catch {}
process.exit(ready ? 0 : 1)
