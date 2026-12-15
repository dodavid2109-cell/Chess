// Stockfish 19 (lite, single-threaded WASM) in a web worker, plus strength levels.
export const LEVELS = [
  { elo: 400, label: 'Beginner' },
  { elo: 800, label: 'Novice' },
  { elo: 1200, label: 'Casual' },
  { elo: 1600, label: 'Club' },
  { elo: 2000, label: 'Expert' },
  { elo: 2300, label: 'Master' },
  { elo: 2600, label: 'Grandmaster' },
  { elo: 2830, label: 'Magnus' },
  { elo: 3190, label: 'Stockfish, full strength' },
];
export const MIN_ELO = 400, MAX_ELO = 3190;

export function levelName(elo) {
  let best = LEVELS[0];
  for (const l of LEVELS) if (Math.abs(l.elo - elo) < Math.abs(best.elo - elo)) best = l;
  return Math.abs(best.elo - elo) <= 60 ? best.label : '';
}

export class Engine {
  constructor() {
    this.w = new Worker('vendor/stockfish/stockfish-19-lite-single.js');
    this.listeners = new Set();
    this.w.onmessage = e => { const line = typeof e.data === 'string' ? e.data : ''; for (const f of [...this.listeners]) f(line); };
    this.ready = this.cmdWait('uci', l => l === 'uciok').then(() => this.cmdWait('isready', l => l === 'readyok'));
    this.busy = Promise.resolve();
  }
  send(c) { this.w.postMessage(c); }
  cmdWait(c, done, onLine) {
    return new Promise(res => {
      const f = l => { onLine && onLine(l); if (done(l)) { this.listeners.delete(f); res(l); } };
      this.listeners.add(f); this.send(c);
    });
  }
  // serialize jobs so a review and a move never interleave
  queue(job) { const p = this.busy.then(job, job); this.busy = p.catch(() => {}); return p; }
  stop() { this.send('stop'); }
  terminate() { this.w.terminate(); }

  async analyse(fen, { depth = 12, movetime, multipv = 1, limitElo = null, skill = null } = {}) {
    return this.queue(async () => {
      await this.ready;
      this.send('ucinewgame');
      this.send(`setoption name MultiPV value ${multipv}`);
      this.send(`setoption name UCI_LimitStrength value ${limitElo ? 'true' : 'false'}`);
      if (limitElo) this.send(`setoption name UCI_Elo value ${limitElo}`);
      this.send(`setoption name Skill Level value ${skill ?? 20}`);
      await this.cmdWait('isready', l => l === 'readyok');
      this.send(`position fen ${fen}`);
      const lines = {};
      const go = movetime ? `go movetime ${movetime}` : `go depth ${depth}`;
      const best = await this.cmdWait(go, l => l.startsWith('bestmove'), l => {
        if (!l.startsWith('info') || !l.includes(' pv ')) return;
        const mpv = +(l.match(/ multipv (\d+)/) || [0, 1])[1];
        const cp = l.match(/ score cp (-?\d+)/), mate = l.match(/ score mate (-?\d+)/);
        const pv = l.split(' pv ')[1].trim().split(' ');
        const d = +(l.match(/ depth (\d+)/) || [0, 0])[1];
        lines[mpv] = { cp: cp ? +cp[1] : null, mate: mate ? +mate[1] : null, pv, depth: d };
      });
      return { best: best.split(' ')[1], lines: Object.keys(lines).sort((a, b) => a - b).map(k => lines[k]) };
    });
  }

  // Choose a move for the computer at a given rating.
  async play(fen, elo, legalUci) {
    if (elo >= MAX_ELO) {
      return (await this.analyse(fen, { movetime: 1500 })).best;
    }
    if (elo >= 1320) {
      const t = 300 + (elo - 1320) / (MAX_ELO - 1320) * 1200;
      return (await this.analyse(fen, { movetime: Math.round(t), limitElo: elo })).best;
    }
    // Below Stockfish's own floor: shallow search, then human-like slips.
    const k = (1320 - elo) / (1320 - 400);              // 0 at 1320, 1 at 400
    const depth = Math.max(1, Math.round(6 - 5 * k));
    const res = await this.analyse(fen, { depth, multipv: 5, skill: 0 });
    const blunder = 0.06 + 0.34 * k;
    if (Math.random() < blunder && legalUci.length) return legalUci[Math.floor(Math.random() * legalUci.length)];
    const ls = res.lines.filter(l => l.pv && l.pv[0]);
    if (!ls.length) return res.best;
    const score = l => l.mate != null ? (l.mate > 0 ? 10000 - l.mate : -10000 - l.mate) : l.cp;
    const top = score(ls[0]);
    const temp = 40 + 260 * k; // centipawns
    const ws = ls.map(l => Math.exp((score(l) - top) / temp));
    let r = Math.random() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < ls.length; i++) { r -= ws[i]; if (r <= 0) return ls[i].pv[0]; }
    return ls[0].pv[0];
  }
}

// Lichess-style win% and move accuracy
export const winPct = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
export const moveAccuracy = (before, after) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * (before - after)) - 3.1669));
export function evalToCp(line, whiteToMove) {
  // returns centipawns from White's point of view
  let cp = line.mate != null ? (line.mate > 0 ? 10000 - line.mate * 10 : -10000 - line.mate * 10) : line.cp;
  return whiteToMove ? cp : -cp;
}
