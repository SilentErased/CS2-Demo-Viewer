import { Pencil, Undo2, Trash2 } from 'lucide-react';
import { read_strokes, write_strokes, type radar_stroke } from '../local/radar_notes';
import { use_local_review } from '../local/review';
// The radar (radar/): `mini` is the corner map at the top of the HUD's left column, a button that
// opens the full view; `full` fills the viewport in place of the 3D view, with wheel zoom about
// the cursor, drag to pan, double-click to reset and a click on a player to follow them; on a
// touch screen a two-finger pinch zooms, one finger pans, and a tap follows the player whose
// disc is within a finger's reach (`PICK`). A press that closed an open panel only closes it.
// Both draw through a `RadarController`, which redraws from the store; React renders this once.
// A map without a radar (no assets, or an overview that does not load) shows no minimap.

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { PICK } from '../geo/pick';
import { RadarController, type RadarMode } from '../radar/controller';
import { loadRadar, type RadarAssets } from '../radar/overview';
import { isDismissal } from '../state/dismiss';
import { playbackStore, usePlayback } from '../state/store';
import styles from './Radar.module.css';

/**
 * One load per map, shared by the minimap and the full view; a load that came to nothing is
 * forgotten, so the next mount tries again.
 */
const loads = new Map<string, Promise<RadarAssets | null>>();

function radarFor(map: string): Promise<RadarAssets | null> {
  let p = loads.get(map);
  if (!p) {
    p = loadRadar(map).then((a) => {
      if (!a) loads.delete(map);
      return a;
    });
    loads.set(map, p);
  }
  return p;
}

/** A press that moves less than this (CSS pixels) is a click, not a drag. */
const CLICK_SLOP = 4;
/** A finger's slop is a tap's (`PICK.tapPx`); the mouse's and a pen's, `CLICK_SLOP`. */
const slopOf = (e: { pointerType: string }) =>
  e.pointerType === 'touch' ? PICK.tapPx : CLICK_SLOP;
/** Zoom per wheel notch. */
const WHEEL_STEP = 1.2;

export default function Radar({ mode }: { mode: RadarMode }) {
  const note_key = usePlayback((state) => state.pack?.local_id && `cs2viewer:radar:${state.pack.local_id}:${state.round}`);
  const [drawing, set_drawing] = useState(false);
  const [arrow, set_arrow] = useState(false);
  const [color, set_color] = useState('#ffd08a');
  const [strokes, set_strokes] = useState<radar_stroke[]>([]);
  const active_stroke = useRef<{ stroke: radar_stroke; pointer: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctl = useRef<RadarController | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  /**
   * The press since the first pointer went down: how far it moved, whether it was a gesture
   * (it pinched, or was cancelled), which picks nobody, and its first `pointerdown`, which may
   * have closed a panel (`state/dismiss`) and then picks nobody either.
   */
  const press = useRef<{
    moved: number;
    gesture: boolean;
    down: Event;
  } | null>(null);
  const map = usePlayback((s) => s.map);
  const missing = usePlayback((s) => s.assetsMissing);
  /** Null once a load came to nothing (no overview, an image that failed). */
  const [assets, setAssets] = useState<RadarAssets | null | 'loading'>(
    'loading'
  );
  const ready = assets !== null && assets !== 'loading';

  useEffect(() => {
    if (!map || missing) {
      setAssets(null);
      return;
    }
    setAssets('loading');
    let live = true;
    void radarFor(map).then((a) => {
      if (live) setAssets(a);
    });
    return () => {
      live = false;
    };
  }, [map, missing]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const c = new RadarController({ canvas, mode, store: playbackStore });
    ctl.current = c;
    const box = () => {
      const r = canvas.getBoundingClientRect();
      c.resize(r.width, r.height);
    };
    const ro = new ResizeObserver(box);
    ro.observe(canvas);
    const unsubscribe_lineup = use_local_review.subscribe((next, previous) => {
      if (next.lineup !== previous.lineup) c.invalidate();
    });
    box();
    return () => {
      unsubscribe_lineup();
      ro.disconnect();
      c.dispose();
      ctl.current = null;
    };
  }, [mode]);

  useEffect(() => {
    ctl.current?.setAssets(ready ? assets : null);
  }, [assets, ready]);

  useEffect(() => {
    active_stroke.current = null;
    set_strokes(note_key && mode === 'full' ? read_strokes(note_key) : []);
  }, [note_key, mode]);

  useEffect(() => {
    if (!ctl.current) return;
    ctl.current.strokes = strokes;
    ctl.current.invalidate();
  }, [mode, strokes]);

  function save_strokes(next: radar_stroke[]) {
    set_strokes(next);
    if (note_key) write_strokes(note_key, next);
  }

  const name = ready ? assets.ov.map.replace(/^de_/, '') : 'the map';

  if (mode === 'mini')
    return (
      <button
        type="button"
        className={styles.mini}
        hidden={!ready}
        title="Radar: open the full view (R)"
        aria-label={`Radar of ${name}: open the full view (R)`}
        onClick={() => playbackStore.getState().setRadar(true)}
      >
        <canvas ref={canvasRef} className={styles.canvas} />
      </button>
    );

  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  // Pointers down on the canvas, where each was last. One pans once it has moved past the
  // slop; two pinch (the first two down), zooming about their midpoint and panning with it.
  // A press that was a gesture, or moved past the slop, picks nobody when the last one lifts.
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    if (drawing) {
      if (strokes.length >= 100 || active_stroke.current) return;
      const point = ctl.current?.drawPoint(...at(e));
      if (point) {
        active_stroke.current = { pointer: e.pointerId, stroke: { level: point.level, color, arrow, points: [point.point] } };
      }
      return;
    }
    const ps = pointers.current;
    ps.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ps.size === 1)
      press.current = { moved: 0, gesture: false, down: e.nativeEvent };
    else if (press.current) press.current.gesture = true;
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (drawing) {
      const active = active_stroke.current;
      if (!active || active.pointer !== e.pointerId || active.stroke.points.length >= 500) return;
      const point = ctl.current?.drawPoint(...at(e));
      if (!point || point.level !== active.stroke.level) return;
      if (active.stroke.arrow) active.stroke.points[1] = point.point;
      else active.stroke.points.push(point.point);
      if (ctl.current) {
        ctl.current.strokes = [...strokes, active.stroke];
        ctl.current.invalidate();
      }
      return;
    }
    const ps = pointers.current;
    const p = ps.get(e.pointerId);
    const pr = press.current;
    if (!p || !pr) return;
    const [a, b] = ps.values();
    if (b && (p === a || p === b)) {
      const d0 = Math.hypot(a.x - b.x, a.y - b.y);
      const m0 = { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 };
      p.x = e.clientX;
      p.y = e.clientY;
      const d1 = Math.hypot(a.x - b.x, a.y - b.y);
      const m1 = { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 };
      const c = ctl.current;
      c?.panBy(m1.clientX - m0.clientX, m1.clientY - m0.clientY);
      if (d0 > 0 && d1 > 0) c?.pinch(d1 / d0, ...at(m1));
      return;
    }
    if (b) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    pr.moved += Math.hypot(dx, dy);
    p.x = e.clientX;
    p.y = e.clientY;
    if (pr.gesture || pr.moved >= slopOf(e)) ctl.current?.panBy(dx, dy);
  };
  const up = (e: PointerEvent<HTMLCanvasElement>) => {
    if (drawing) {
      const active = active_stroke.current;
      if (active?.pointer === e.pointerId) {
        active_stroke.current = null;
        if (active.stroke.points.length > 1) save_strokes([...strokes, active.stroke]);
      }
      return;
    }
    const ps = pointers.current;
    if (!ps.delete(e.pointerId) || ps.size > 0) return;
    const pr = press.current;
    press.current = null;
    if (!pr || pr.gesture || pr.moved >= slopOf(e) || isDismissal(pr.down))
      return;
    const [x, y] = at(e);
    const touch = e.pointerType === 'touch';
    const i = ctl.current?.pick(x, y, touch ? PICK.radiusPx : 0) ?? null;
    if (i !== null) playbackStore.getState().setFollow(i);
  };
  const cancel = (e: PointerEvent<HTMLCanvasElement>) => {
    if (active_stroke.current?.pointer === e.pointerId) {
      active_stroke.current = null;
      if (ctl.current) { ctl.current.strokes = strokes; ctl.current.invalidate(); }
    }
    const ps = pointers.current;
    ps.delete(e.pointerId);
    if (press.current) press.current.gesture = true;
    if (ps.size === 0) press.current = null;
  };

  return (
    <div className={styles.full}>
      {note_key && ready && <div className="radar_toolbar">
        <button type="button" aria-pressed={drawing} onClick={() => { set_drawing(!drawing); if (!drawing) playbackStore.getState().pause(); }}><Pencil size={16} /> Draw</button>
        {drawing && <>
          <button type="button" aria-pressed={arrow} onClick={() => set_arrow(!arrow)}>Arrow</button>
          <label>Color <input type="color" value={color} onChange={(event) => set_color(event.target.value)} /></label>
          <button type="button" aria-label="Undo stroke" disabled={!strokes.length} onClick={() => save_strokes(strokes.slice(0, -1))}><Undo2 size={16} /></button>
          <button type="button" aria-label="Clear round drawings" disabled={!strokes.length} onClick={() => save_strokes([])}><Trash2 size={16} /></button>
        </>}
      </div>}
      <canvas
        style={drawing ? { cursor: 'crosshair' } : undefined}
        ref={canvasRef}
        className={styles.canvas}
        role="img"
        aria-label={`Radar of ${name}. Wheel or pinch to zoom, drag to pan, click or tap a player to follow them.`}
        onWheel={(e) => {
          const [x, y] = at(e);
          ctl.current?.zoomAt(x, y, e.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP);
        }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onDoubleClick={() => ctl.current?.reset()}
      />
      {!ready && (
        <p className={styles.none} role="status">
          {assets === 'loading'
            ? 'Loading the radar'
            : 'This map has no radar.'}
        </p>
      )}
    </div>
  );
}
