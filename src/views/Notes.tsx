import { useEffect, useRef, useState } from 'react';
import type { Note } from '../../shared/types';
import { del, get, upload } from '../api';
import { MemberPicker } from '../components/Avatar';
import { useAction, useFamily } from '../family';

const W = 1600;
const H = 1000;
const PAPER = '#fffbea';
const INKS = ['#2b2a33', '#d1495b', '#f4a261', '#2a9d8f', '#3a86ff', '#9b5de5', '#ef476f'];
const SIZES = [{ px: 6, label: 'Thin' }, { px: 14, label: 'Medium' }, { px: 30, label: 'Thick' }];

/** The fridge whiteboard: draw with a finger, save it, and the newest note shows on Today. */
export function NotesView() {
  const { state, version, member, toast } = useFamily();
  const act = useAction();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<{ x: number; y: number } | null>(null);
  const history = useRef<ImageData[]>([]);
  const [ink, setInk] = useState(INKS[0]);
  const [size, setSize] = useState(SIZES[1].px);
  const [eraser, setEraser] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [from, setFrom] = useState<string[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [viewing, setViewing] = useState<Note | null>(null);

  useEffect(() => {
    get<Note[]>('/notes').then(setNotes).catch(() => {});
  }, [version]);

  const ctx = () => canvas.current!.getContext('2d')!;
  const clear = () => {
    const c = ctx();
    c.fillStyle = PAPER;
    c.fillRect(0, 0, W, H);
    history.current = [];
    setDirty(false);
  };
  useEffect(clear, []);

  const point = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const stroke = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const c = ctx();
    c.strokeStyle = eraser ? PAPER : ink;
    c.lineWidth = eraser ? size * 3 : size;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(a.x, a.y);
    c.lineTo(b.x, b.y);
    c.stroke();
  };
  const down = (e: React.PointerEvent) => {
    canvas.current!.setPointerCapture(e.pointerId);
    history.current.push(ctx().getImageData(0, 0, W, H));
    if (history.current.length > 20) history.current.shift();
    const p = point(e);
    drawing.current = p;
    stroke(p, p);
    setDirty(true);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const p = point(e);
    stroke(drawing.current, p);
    drawing.current = p;
  };
  const up = () => {
    drawing.current = null;
  };
  const undo = () => {
    const last = history.current.pop();
    if (last) ctx().putImageData(last, 0, 0);
    if (!history.current.length) setDirty(false);
  };

  const save = async () => {
    const blob = await new Promise<Blob | null>((r) => canvas.current!.toBlob(r, 'image/png'));
    if (!blob) return toast("Couldn't save the drawing");
    const q = from[0] ? `?memberId=${encodeURIComponent(from[0])}` : '';
    if (await act(() => upload(`/notes${q}`, blob), 'Pinned to Today 📌')) {
      clear();
      setFrom([]);
    }
  };

  return (
    <div className="view notes">
      <div className="toolbar">
        <h2 className="toolbar-title">Note board</h2>
        <div className="inks">
          {INKS.map((c) => (
            <button key={c} className={`swatch ${!eraser && ink === c ? 'on' : ''}`} style={{ background: c }} onClick={() => { setInk(c); setEraser(false); }} aria-label={`Ink ${c}`} />
          ))}
        </div>
        <div className="seg">
          {SIZES.map((s) => (
            <button key={s.px} className={size === s.px ? 'on' : ''} onClick={() => setSize(s.px)}>{s.label}</button>
          ))}
        </div>
        <button className={`btn ${eraser ? 'primary' : ''}`} onClick={() => setEraser(!eraser)}>🧽 Eraser</button>
        <button className="btn" onClick={undo} disabled={!dirty}>↩︎ Undo</button>
        <button className="btn" onClick={clear} disabled={!dirty}>Clear</button>
      </div>
      <canvas
        ref={canvas}
        width={W}
        height={H}
        className="note-canvas"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <div className="toolbar">
        <span className="muted">From</span>
        <MemberPicker members={state!.members} value={from} onChange={(ids) => setFrom(ids.slice(-1))} />
        <span className="spacer" />
        <button className="btn primary big" disabled={!dirty} onClick={save}>📌 Pin it</button>
      </div>

      {notes.length > 0 && (
        <>
          <h3>Recent notes</h3>
          <div className="note-grid">
            {notes.map((n) => {
              const m = n.memberId ? member(n.memberId) : undefined;
              return (
                <button key={n.id} className="note-thumb" onClick={() => setViewing(n)}>
                  <img src={`/api/notes/${n.id}/image`} alt="" loading="lazy" />
                  <span className="muted small">{m ? `${m.emoji} ${m.name} · ` : ''}{new Date(n.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {viewing && (
        <div className="lightbox" onPointerDown={(e) => e.target === e.currentTarget && setViewing(null)}>
          <img src={`/api/notes/${viewing.id}/image`} alt="Note" />
          <div className="lightbox-bar">
            <button className="btn danger" onClick={async () => (await act(() => del(`/notes/${viewing.id}`), 'Wiped')) && setViewing(null)}>Wipe this note</button>
            <button className="btn" onClick={() => setViewing(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}
