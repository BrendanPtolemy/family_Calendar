import { useEffect, useRef, useState } from 'react';
import type { Photo } from '../../shared/types';
import { del, get, patch, upload } from '../api';
import { useAction, useFamily } from '../family';
import { prepareForFrame } from '../photos';
import { onThisDayLabel } from '../wall';

/** The photo frame: what the screensaver shows, with "On this day" up top. */
export function PhotosView() {
  const { state, isParent, requireParent, version, toast, refresh } = useFamily();
  const act = useAction();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [viewing, setViewing] = useState<Photo | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const today = state!.today;

  useEffect(() => {
    get<Photo[]>('/photos').then(setPhotos).catch(() => {});
  }, [version]);

  const year = Number(today.slice(0, 4));
  const onThisDay = photos.filter((p) => p.takenAt && p.takenAt.slice(5) === today.slice(5) && Number(p.takenAt.slice(0, 4)) < year);

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    let ok = 0;
    for (const [i, file] of list.entries()) {
      setProgress(`Adding ${i + 1} of ${list.length}…`);
      try {
        const { blob, takenAt } = await prepareForFrame(file);
        await upload(`/photos${takenAt ? `?takenAt=${takenAt}` : ''}`, blob);
        ok++;
      } catch (e) {
        toast(`${file.name}: ${(e as Error).message}`);
      }
    }
    setProgress(null);
    if (picker.current) picker.current.value = '';
    if (ok) toast(`Added ${ok} photo${ok > 1 ? 's' : ''}`);
    await refresh();
  };

  return (
    <div className="view photos">
      <div className="toolbar">
        <h2 className="toolbar-title">Photos</h2>
        <span className="muted small">They play on the wall when nobody's using it.</span>
        <span className="spacer" />
        {progress && <span className="muted">{progress}</span>}
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => addFiles(e.target.files)} />
        <button className="btn primary" disabled={!!progress} onClick={() => requireParent(() => picker.current?.click())}>＋ Add photos</button>
      </div>

      {onThisDay.length > 0 && (
        <section className="card on-this-day">
          <h3>📸 On this day</h3>
          <div className="photo-grid">
            {onThisDay.map((p) => (
              <button key={p.id} className="photo" onClick={() => setViewing(p)}>
                <img src={`/api/photos/${p.id}/image`} alt={p.caption ?? ''} loading="lazy" />
                <span className="photo-tag">{onThisDayLabel(year - Number(p.takenAt!.slice(0, 4)))}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {photos.length ? (
        <div className="photo-grid">
          {photos.map((p) => (
            <button key={p.id} className="photo" onClick={() => setViewing(p)}>
              <img src={`/api/photos/${p.id}/image`} alt={p.caption ?? ''} loading="lazy" />
            </button>
          ))}
        </div>
      ) : (
        <p className="empty">No photos yet. A parent can add some from their phone with ＋ Add photos.</p>
      )}

      {viewing && (
        <PhotoViewer
          photo={viewing}
          isParent={isParent}
          onClose={() => setViewing(null)}
          onCaption={(caption) => act(() => patch(`/photos/${viewing.id}`, { caption }), 'Saved')}
          onDelete={async () => {
            if (confirm('Remove this photo from the frame?') && (await act(() => del(`/photos/${viewing.id}`), 'Removed'))) setViewing(null);
          }}
        />
      )}
    </div>
  );
}

function PhotoViewer({ photo, isParent, onClose, onCaption, onDelete }: { photo: Photo; isParent: boolean; onClose: () => void; onCaption: (c: string) => void; onDelete: () => void }) {
  const [caption, setCaption] = useState(photo.caption ?? '');
  return (
    <div className="lightbox" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <img src={`/api/photos/${photo.id}/image`} alt={photo.caption ?? ''} />
      <div className="lightbox-bar">
        {photo.takenAt && <span>{new Date(`${photo.takenAt}T12:00`).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })}</span>}
        {isParent ? (
          <>
            <input value={caption} maxLength={120} placeholder="Add a caption" onChange={(e) => setCaption(e.target.value)} />
            <button className="btn" disabled={caption === (photo.caption ?? '')} onClick={() => onCaption(caption)}>Save</button>
            <button className="btn danger" onClick={onDelete}>Remove</button>
          </>
        ) : (
          photo.caption && <span>{photo.caption}</span>
        )}
        <button className="btn" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
