import config from './config.js';
import { deriveRoom, seal, open } from './crypto.js';

export const isPreview = !config.apiKey;

// A backend moves sealed bytes around; it never sees anything readable.
//   getRoom(room) / putRoom(room, doc) / watchRoom(room, cb)
//   watch(room, kind, max, cb) / put(room, kind, id, doc) / del(room, kind, id)
let backendPromise;
const backend = () => (backendPromise ??= isPreview ? localBackend() : cloudBackend());

async function cloudBackend() {
  const f = await import('./vendor/firestore.js');
  const { emulatorPort, ...options } = config;
  const db = f.initializeFirestore(f.initializeApp(options), {
    localCache: f.persistentLocalCache({ tabManager: f.persistentMultipleTabManager() }),
  });
  if (emulatorPort) f.connectFirestoreEmulator(db, '127.0.0.1', emulatorPort);
  const roomRef = (room) => f.doc(db, 'rooms', room);
  const wrap = ({ t, d }) => ({ t, d: f.Bytes.fromUint8Array(d) });
  const unwrap = (s) => ({
    id: s.id, t: s.data().t, d: s.data().d.toUint8Array(), pending: s.metadata.hasPendingWrites,
  });
  return {
    async getRoom(room) {
      const s = await f.getDocFromServer(roomRef(room));
      return s.exists() ? unwrap(s) : null;
    },
    putRoom: (room, d) => f.setDoc(roomRef(room), wrap(d)),
    watchRoom: (room, cb, err) => f.onSnapshot(roomRef(room), (s) => s.exists() && cb(unwrap(s)), err),
    watch: (room, kind, max, cb, err) => f.onSnapshot(
      f.query(f.collection(db, 'rooms', room, kind), f.orderBy('t', 'desc'), f.limit(max)),
      { includeMetadataChanges: true }, (s) => cb(s.docs.map(unwrap)), err),
    put: (room, kind, id, d) => f.setDoc(f.doc(db, 'rooms', room, kind, id), wrap(d)),
    del: (room, kind, id) => f.deleteDoc(f.doc(db, 'rooms', room, kind, id)),
  };
}

async function localBackend() {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open('two-of-us-preview', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'path' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const run = (mode, fn) => new Promise((res, rej) => {
    const r = fn(db.transaction('docs', mode).objectStore('docs'));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const watchers = new Set();
  const changed = () => watchers.forEach((w) => w());
  const watcher = (fn, err) => {
    const w = () => fn().catch(err);
    watchers.add(w);
    w();
    return () => watchers.delete(w);
  };
  const getRoom = (room) => run('readonly', (s) => s.get(room));
  return {
    getRoom,
    putRoom: (room, d) => run('readwrite', (s) => s.put({ path: room, ...d })).then(changed),
    watchRoom: (room, cb, err) => watcher(async () => { const r = await getRoom(room); if (r) cb(r); }, err),
    watch: (room, kind, max, cb, err) => watcher(async () => {
      const p = `${room}/${kind}/`;
      const all = await run('readonly', (s) => s.getAll(IDBKeyRange.bound(p, p + '\uffff')));
      cb(all.sort((a, b) => b.t - a.t).slice(0, max));
    }, err),
    put: (room, kind, id, d) =>
      run('readwrite', (s) => s.put({ path: `${room}/${kind}/${id}`, id, ...d })).then(changed),
    del: (room, kind, id) => run('readwrite', (s) => s.delete(`${room}/${kind}/${id}`)).then(changed),
  };
}

export async function openRoom(code, onError) {
  const { id: room, key } = await deriveRoom(code);
  const be = await backend();
  const stops = {};

  return {
    async getProfile() {
      const d = await be.getRoom(room);
      return d ? (await open(key, d.d)).data : null;
    },
    async setProfile(profile) {
      await be.putRoom(room, { t: Date.now(), d: await seal(key, profile) });
    },
    watchProfile(cb) {
      stops.profile = be.watchRoom(room, async (d) => {
        try { cb((await open(key, d.d)).data); } catch (e) { onError(e); }
      }, onError);
    },
    // Calls cb with newest-first items. Watching a kind again replaces the old watch.
    watch(kind, max, cb) {
      stops[kind]?.();
      const cache = new Map();
      let turn = 0;
      stops[kind] = be.watch(room, kind, max, async (docs) => {
        const mine = ++turn;
        const items = await Promise.all(docs.map(async (d) => {
          if (!cache.has(d.id)) {
            // One unreadable item must not hide the rest.
            cache.set(d.id, open(key, d.d).catch(() => null));
          }
          const o = await cache.get(d.id);
          return o && { ...o.data, blob: o.blob, id: d.id, t: d.t, pending: !!d.pending };
        }));
        if (mine === turn) cb(items.filter(Boolean), docs.length >= max);
      }, onError);
    },
    async add(kind, data, blob) {
      const d = await seal(key, data, blob);
      await be.put(room, kind, crypto.randomUUID(), { t: Date.now(), d });
    },
    remove: (kind, id) => be.del(room, kind, id),
    close: () => Object.values(stops).forEach((s) => s()),
  };
}
