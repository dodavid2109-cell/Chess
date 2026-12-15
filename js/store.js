// Everything is kept in this browser (IndexedDB). Export/import moves it between devices.
const DB = 'orbital-chess', VER = 1;
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('games')) d.createObjectStore('games', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('library')) d.createObjectStore('library', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}
export const store = {
  putGame: g => tx('games', 'readwrite', s => s.put(g)),
  getGame: id => tx('games', 'readonly', s => s.get(id)),
  delGame: id => tx('games', 'readwrite', s => s.delete(id)),
  allGames: async () => (await tx('games', 'readonly', s => s.getAll())).sort((a, b) => a.date - b.date),
  putLib: g => tx('library', 'readwrite', s => s.put(g)),
  delLib: id => tx('library', 'readwrite', s => s.delete(id)),
  allLib: () => tx('library', 'readonly', s => s.getAll()),
  get: k => tx('kv', 'readonly', s => s.get(k)),
  set: (k, v) => tx('kv', 'readwrite', s => s.put(v, k)),
};

export function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function gameToPgn(g) {
  const tags = {
    Event: g.event || 'Orbital Chess', Site: 'chess.daviddavid.world',
    Date: new Date(g.date).toISOString().slice(0, 10).replace(/-/g, '.'),
    White: g.white, Black: g.black, Result: g.result || '*',
  };
  if (g.whiteElo) tags.WhiteElo = g.whiteElo; if (g.blackElo) tags.BlackElo = g.blackElo;
  if (g.opening) { tags.ECO = g.opening.eco; tags.Opening = g.opening.name; }
  if (g.startFen) { tags.SetUp = '1'; tags.FEN = g.startFen; }
  if (g.termination) tags.Termination = g.termination;
  let s = Object.entries(tags).map(([k, v]) => `[${k} "${String(v).replace(/"/g, "'")}"]`).join('\n') + '\n\n';
  const startBlack = g.startFen && g.startFen.split(' ')[1] === 'b';
  const startNo = g.startFen ? +g.startFen.split(' ')[5] : 1;
  let line = '';
  g.moves.forEach((m, i) => {
    const ply = i + (startBlack ? 1 : 0), no = startNo + Math.floor(ply / 2);
    if (ply % 2 === 0) line += `${no}. `; else if (i === 0) line += `${no}... `;
    line += m + ' ';
  });
  s += (line + (g.result || '*')).replace(/(.{1,78})(\s|$)/g, '$1\n');
  return s.trim() + '\n';
}
