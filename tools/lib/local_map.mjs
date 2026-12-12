import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function local_map_source(raw) {
  const hash = createHash('sha256').update(fs.readFileSync(path.join(raw, 'rip.json')));
  for (const name of ['world.glb', 'world_collision.glb', 'model-poses.json', 'entities/default_ents.vents']) {
    const stat = fs.statSync(path.join(raw, name), { throwIfNoEntry: false });
    hash.update(JSON.stringify([name, stat?.size, stat?.mtimeMs]));
  }
  return hash.digest('hex');
}

export function collision_ready(dir) {
  try {
    const fd = fs.openSync(path.join(dir, 'tactical_collision.bin'), 'r');
    try {
      const header = Buffer.alloc(8);
      return fs.readSync(fd, header, 0, 8, 0) === 8 && header.toString('ascii', 0, 4) === 'TC01' &&
        header.readUInt32LE(4) > 0 && fs.fstatSync(fd).size === 8 + header.readUInt32LE(4) * 36;
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

export function local_geometry_ready(paths) {
  const report = JSON.parse(fs.readFileSync(path.join(paths.out, 'shrink.json'), 'utf8'));
  if (!report.local_renderer || report.local_source !== local_map_source(paths.raw)) return false;
  return [['world.glb', 'world'], ['hull.glb', 'hull'], ['entities.glb', 'entities']].every(([name, key]) => {
    const stat = fs.statSync(path.join(paths.out, name), { throwIfNoEntry: false });
    return key === 'entities' && !report.bytes?.entities ? !stat : stat?.size > 0 && stat.size === report.bytes?.[key];
  }) && collision_ready(paths.out);
}
