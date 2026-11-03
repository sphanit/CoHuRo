// What the page keeps in this browser: a few settings in localStorage, and the robots and worlds imported in the page
// in IndexedDB. All names start with 'cohuro-'.

// localStorage keys
export const KEYS = {
  sound: 'cohuro-sound',                // sound on/off and volume (voice.js)
  bodySensors: 'cohuro-body-sensors',   // sensors saved for a body in the Robots window (urdf.js)
  rosUrl: 'cohuro-ros-url',             // the bridge's address last connected to (main.js)
  inspector: 'cohuro-inspector',        // inspector open or collapsed (main.js)
};

// An IndexedDB database with one object store, opened once per page.
const opened = new Map();
export function openStore(name, store) {
  if (!opened.has(name)) opened.set(name, open(name, store).catch(e => { opened.delete(name); throw e; }));
  return opened.get(name);
}

function open(name, store) {
  return new Promise((res, rej) => {
    let rq;
    try { rq = indexedDB.open(name, 1); } catch (e) { rej(e); return; }
    rq.onupgradeneeded = () => rq.result.createObjectStore(store);
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
