const NAME = 'orbit-chat';
let dbp;

function open() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => {
      const s = r.result.createObjectStore('messages', { keyPath: 'id' });
      s.createIndex('room', 'room');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}

async function run(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction('messages', mode);
    const req = fn(t.objectStore('messages'));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}

export const saveMessage = (m) => run('readwrite', (s) => s.put(m)).catch(console.warn);

export const loadMessages = async (room) =>
  ((await run('readonly', (s) => s.index('room').getAll(room)).catch(() => [])) || []).sort(
    (a, b) => a.ts - b.ts
  );

export async function clearRoom(room) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction('messages', 'readwrite');
    const rq = t.objectStore('messages').index('room').openCursor(IDBKeyRange.only(room));
    rq.onsuccess = () => {
      const c = rq.result;
      if (c) { c.delete(); c.continue(); }
    };
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
}
