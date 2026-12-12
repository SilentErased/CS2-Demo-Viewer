import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { BufferAttribute, BufferGeometry, Group, LineSegments, LineBasicMaterial, MathUtils, Mesh, MeshBasicMaterial, Object3D, Texture, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { bounds, sample, scene_point, team_color, unit } from './playback'
import type { camera_mode, match, mistake, round_data, vec } from './types'

export type view_props = {
  match_data: match
  data: round_data
  mode: camera_mode
  player_id: string
  tick: RefObject<number>
  review: mistake | null
}

function release(world: Object3D) {
  world.traverse((object) => {
    if (!(object instanceof Mesh)) return
    object.geometry.dispose()
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose()
      material.dispose()
    }
  })
}

function use_world(map: string) {
  const [result, set_result] = useState<{ map: string; world: Group | null }>()
  useEffect(() => {
    let stopped = false
    let loaded: Group | undefined
    const prefix = '/map_assets/' + encodeURIComponent(map) + '/'
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    loader.loadAsync(prefix + 'world_lo.glb').catch(() => loader.loadAsync(prefix + 'world.glb')).then((gltf) => {
      if (stopped) { release(gltf.scene); return }
      loaded = gltf.scene
      loaded.traverse((object) => {
        if (!(object instanceof Mesh)) return
        const replace = (material: MeshBasicMaterial) => {
          const basic = new MeshBasicMaterial({ map: material.map, color: material.color, vertexColors: material.vertexColors,
            side: material.side, alphaTest: material.alphaTest, opacity: material.opacity, transparent: material.transparent })
          material.dispose()
          return basic
        }
        object.material = Array.isArray(object.material) ? object.material.map(replace) : replace(object.material)
      })
      set_result({ map, world: loaded })
    }).catch(() => { if (!stopped) set_result({ map, world: null }) })
    return () => { stopped = true; if (loaded) release(loaded) }
  }, [map])
  return result?.map === map ? result.world : undefined
}

function fallback_cells(data: round_data) {
  const snapped = new Map<string, vec>()
  for (let i = 0; i < data.frames.length; i += 8) {
    for (const player of data.frames[i].players) {
      if (!player.alive) continue
      const { x, y, z } = player.position
      const cell = { x: Math.round(x / 128), y: Math.round(y / 128), z: Math.round(z / 64) }
      snapped.set(`${cell.x},${cell.y},${cell.z}`, { x: cell.x * 128, y: cell.y * 128, z: cell.z * 64 - 10 })
    }
  }
  return [...snapped.values()]
}

function ActivityFloor({ data }: { data: round_data }) {
  const tiles = useMemo(() => fallback_cells(data), [data])
  const mesh = useRef<import('three').InstancedMesh>(null)
  useEffect(() => {
    if (!mesh.current) return
    const marker = new Object3D()
    tiles.forEach((point, index) => {
      marker.position.set(...scene_point(point))
      marker.updateMatrix()
      mesh.current!.setMatrixAt(index, marker.matrix)
    })
    mesh.current.instanceMatrix.needsUpdate = true
    mesh.current.computeBoundingSphere()
  }, [tiles])
  return <instancedMesh ref={mesh} args={[undefined, undefined, tiles.length]}>
    <boxGeometry args={[3.18, 0.12, 3.18]} /><meshBasicMaterial color="#233544" />
  </instancedMesh>
}

function World({ view, world }: { view: view_props; world: Group | null | undefined }) {
  const groups = useRef(new Map<string, Group>())
  const outlines = useRef(new Map<string, Mesh>())
  const smokes = useRef<(Mesh | null)[]>([])
  const controls = useRef<OrbitControls | null>(null)
  const keys = useRef(new Set<string>())
  const { camera, gl } = useThree()
  const positions = useMemo(() => bounds(view.data), [view.data])
  const aim = useMemo(() => new Vector3(), [])
  const movement = useMemo(() => new Vector3(), [])
  const left = useMemo(() => new Vector3(), [])
  const up = useMemo(() => new Vector3(0, 1, 0), [])
  const lines = useMemo(() => {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(view.match_data.players.length * 6), 3))
    const line = new LineSegments(geometry, new LineBasicMaterial({ color: '#ffc16c', transparent: true, opacity: 0.72, depthTest: false, depthWrite: false }))
    line.frustumCulled = false
    line.renderOrder = 5
    return line
  }, [view.match_data.players.length])
  useEffect(() => () => { lines.geometry.dispose(); (lines.material as LineBasicMaterial).dispose() }, [lines])

  useEffect(() => {
    if (view.mode !== 'free') return
    const { low, high } = positions
    const [x, y, z] = scene_point({ x: (low.x + high.x) / 2, y: (low.y + high.y) / 2, z: low.z })
    const radius = Math.max(32, (high.x - low.x) * unit, (high.y - low.y) * unit)
    camera.position.set(x + radius * 0.36, y + radius * 0.78, z + radius * 0.70)
    camera.up.set(0, 1, 0)
    const orbit = new OrbitControls(camera, gl.domElement)
    orbit.target.set(x, y + 3, z)
    orbit.enableDamping = true
    orbit.dampingFactor = .12
    orbit.maxDistance = 500
    orbit.update()
    controls.current = orbit
    const down = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('input,select,textarea,button')) return
      keys.current.add(event.code)
    }
    const release = (event: KeyboardEvent) => keys.current.delete(event.code)
    const reset = () => keys.current.clear()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', reset)
    return () => {
      orbit.dispose()
      controls.current = null
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', reset)
      reset()
    }
  }, [view.mode, positions, camera, gl])

  useFrame((_, delta) => {
    const current = sample(view.data, view.tick.current)
    const followed = current.players.find((player) => player.id === view.player_id)
    const overlays = view.review ? new Set(view.review.related_ids) : null
    for (const group of groups.current.values()) group.visible = false
    let line_count = 0
    const attribute = lines.geometry.getAttribute('position') as BufferAttribute
    for (const player of current.players) {
      const group = groups.current.get(player.id)
      if (!group) continue
      const highlight = overlays?.has(player.id) && player.alive
      group.visible = player.alive && (view.mode !== 'pov' || player.id !== view.player_id)
      group.position.set(...scene_point(player.position))
      group.rotation.y = MathUtils.degToRad(player.yaw)
      const materials = group.children.slice(0, 2)
      for (const object of materials) ((object as Mesh).material as MeshBasicMaterial).color.set(team_color(player.team))
      const outline = outlines.current.get(player.id)
      if (outline) outline.visible = !!highlight
      if (highlight && followed && player.id !== followed.id) {
        const a = scene_point({ ...followed.position, z: followed.position.z + followed.eye_height })
        const b = scene_point({ ...player.position, z: player.position.z + player.eye_height })
        attribute.setXYZ(line_count++, ...a)
        attribute.setXYZ(line_count++, ...b)
      }
    }
    attribute.needsUpdate = true
    lines.geometry.setDrawRange(0, line_count)
    for (let i = 0; i < smokes.current.length; i++) {
      const mesh = smokes.current[i]
      if (!mesh) continue
      const smoke = current.smokes?.[i]
      mesh.visible = !!smoke
      if (smoke) mesh.position.set(...scene_point(smoke.position))
    }
    if (view.mode === 'pov' && followed) {
      const yaw = MathUtils.degToRad(followed.yaw)
      const pitch = MathUtils.degToRad(followed.pitch)
      camera.position.set(...scene_point({ ...followed.position, z: followed.position.z + followed.eye_height }))
      aim.set(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
      camera.lookAt(aim.add(camera.position))
    }
    if (controls.current) {
      const key = keys.current
      const pace = Math.min(delta, .05) * (key.has('ShiftLeft') ? 35 : 12)
      camera.getWorldDirection(aim)
      aim.y = 0
      aim.normalize()
      left.crossVectors(aim, up).normalize()
      movement.set(0, Number(key.has('KeyE')) - Number(key.has('KeyQ')), 0)
      movement.addScaledVector(aim, Number(key.has('KeyW')) - Number(key.has('KeyS')))
      movement.addScaledVector(left, Number(key.has('KeyD')) - Number(key.has('KeyA')))
      movement.multiplyScalar(pace)
      camera.position.add(movement)
      controls.current.target.add(movement)
      controls.current.update()
    }
  })

  return <>
    <ambientLight intensity={1.15} />
    {world ? <primitive object={world} /> : <ActivityFloor data={view.data} />}
    <gridHelper args={[252, 100, '#3e5666', '#1c303e']} position={[0, (positions.low.z - 36) * unit, 0]} />
    {view.match_data.players.map((player) => <group key={player.id} ref={(group) => {
      if (group) groups.current.set(player.id, group)
      else { groups.current.delete(player.id); outlines.current.delete(player.id) }
    }}>
      <mesh position={[0, .77, 0]}><capsuleGeometry args={[.27, .88, 4, 8]} /><meshBasicMaterial color="#78b8f0" /></mesh>
      <mesh position={[0, 1.51, 0]}><sphereGeometry args={[.19, 10, 8]} /><meshBasicMaterial color="#78b8f0" /></mesh>
      <mesh position={[0, 1.07, .33]}><boxGeometry args={[.15, .12, .64]} /><meshBasicMaterial color="#d9d1b9" /></mesh>
      <mesh position={[0, .85, 0]} renderOrder={6} ref={(mesh) => { if (mesh) outlines.current.set(player.id, mesh) }}>
        <capsuleGeometry args={[.35, 1.12, 4, 8]} /><meshBasicMaterial color="#ffd87a" wireframe transparent opacity={0.72} depthTest={false} depthWrite={false} />
      </mesh>
    </group>)}
    {Array.from({ length: 32 }, (_, i) => <mesh key={i} ref={(mesh) => { smokes.current[i] = mesh }} visible={false}>
      <sphereGeometry args={[144 * unit, 12, 8]} /><meshBasicMaterial color="#8c9ba8" transparent opacity={.31} depthWrite={false} />
    </mesh>)}
    <primitive object={lines} />
  </>
}

export function Scene(view: view_props) {
  const world = use_world(view.match_data.map)
  const webgl = useMemo(() => {
    try { return !!document.createElement('canvas').getContext('webgl2') } catch { return false }
  }, [])
  if (!webgl) return <div className="viewport_message">WebGL 2 is unavailable. Switch to Tactical radar.</div>
  return <>
    <Canvas dpr={[1, 1.5]} camera={{ near: .08, far: 850, fov: 72, position: [45, 65, 55] }} gl={{ antialias: true }}>
      <color attach="background" args={['#0d161f']} />
      <fog attach="fog" args={['#0d161f', 120, 340]} />
      <World view={view} world={world} />
    </Canvas>
    {world === null && <span className="view_note">Position trace · map assets unavailable</span>}
    {view.mode === 'pov' && <span className="pov_crosshair" aria-hidden="true" />}
  </>
}
