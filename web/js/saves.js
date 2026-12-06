// The world kept in the browser (IndexedDB): the core's save (mp_save), packed with gzip, with when it was
// made and where the camera was. One autosave slot; it is written every two minutes of play and whenever
// the page is hidden (switching apps, locking the phone, closing the tab).

const DB = 'moonpixel', STORE = 'saves', KEY = 'auto';

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}

async function pack(bytes) {
  if (typeof CompressionStream === 'undefined') return new Blob([bytes]);
  return new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
}
async function unpack(blob, packed) {
  if (!packed) return blob.arrayBuffer();
  return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** The saved world, unpacked ({ data: ArrayBuffer, at, time, population, cam }), or null. */
export async function readSave() {
  try {
    const rec = await tx('readonly', (s) => s.get(KEY));
    if (!rec) return null;
    return { ...rec, data: await unpack(rec.blob, rec.packed) };
  } catch (e) { console.warn('save: could not read', e); return null; }
}

/** Keep `bytes` (the core's save) as the autosave. */
export async function writeSave(bytes, info) {
  const blob = await pack(bytes);
  const rec = { blob, packed: typeof CompressionStream !== 'undefined', at: Date.now(), size: blob.size, ...info };
  await tx('readwrite', (s) => s.put(rec, KEY));
  return rec;
}

export async function saveInfo() {
  try { const r = await tx('readonly', (s) => s.get(KEY)); return r ? { at: r.at, size: r.size, time: r.time, population: r.population } : null; }
  catch { return null; }
}

export async function clearSave() { await tx('readwrite', (s) => s.delete(KEY)); }
