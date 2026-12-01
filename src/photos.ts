// Getting phone photos ready for the frame: read the date they were taken
// (for "On this day") and shrink them so the wall loads them quickly.

const MAX_EDGE = 2048;

/** DateTimeOriginal (or DateTime) from a JPEG's EXIF block, as YYYY-MM-DD. */
export function exifDate(buf: ArrayBuffer): string | undefined {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return undefined;
  let off = 2;
  while (off + 4 <= v.byteLength) {
    const marker = v.getUint16(off);
    const len = v.getUint16(off + 2);
    if (marker === 0xffe1 && v.getUint32(off + 4) === 0x45786966) return readTiff(v, off + 10);
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return undefined;
    off += 2 + len;
  }
  return undefined;
}

function readTiff(v: DataView, tiff: number): string | undefined {
  if (tiff + 8 > v.byteLength) return undefined;
  const little = v.getUint16(tiff) === 0x4949;
  const u16 = (o: number) => v.getUint16(o, little);
  const u32 = (o: number) => v.getUint32(o, little);
  const ascii = (o: number, n: number) => {
    let s = '';
    for (let i = 0; i < n && o + i < v.byteLength; i++) s += String.fromCharCode(v.getUint8(o + i));
    return s;
  };
  const tags = (ifd: number) => {
    const out = new Map<number, number>();
    if (ifd + 2 > v.byteLength) return out;
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (e + 12 > v.byteLength) break;
      out.set(u16(e), e);
    }
    return out;
  };
  const dateAt = (entry: number | undefined) => {
    if (entry === undefined) return undefined;
    const s = ascii(tiff + u32(entry + 8), 19); // "2023:10:05 14:22:01"
    const m = s.match(/^(\d{4}):(\d{2}):(\d{2})/);
    return m && m[1] !== '0000' ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
  };
  const ifd0 = tags(tiff + u32(tiff + 4));
  const exifPtr = ifd0.get(0x8769);
  const exif = exifPtr !== undefined ? tags(tiff + u32(exifPtr + 8)) : new Map<number, number>();
  return dateAt(exif.get(0x9003)) ?? dateAt(ifd0.get(0x0132));
}

/** Resize to fit MAX_EDGE and re-encode as JPEG (also turns HEIC/odd formats into something every screen shows). */
export async function prepareForFrame(file: File): Promise<{ blob: Blob; takenAt?: string }> {
  const takenAt = exifDate(await file.slice(0, 256 * 1024).arrayBuffer()) ?? localDate(file.lastModified);
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.86));
  if (!blob) throw new Error(`Couldn't read ${file.name}`);
  return { blob, takenAt };
}

function localDate(ms: number): string | undefined {
  if (!ms) return undefined;
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
