import { Chess } from 'chess.js';
import { BoardScene } from './scene.js?v=1797400764';
import { Engine, LEVELS, MIN_ELO, MAX_ELO, levelName, winPct, moveAccuracy, evalToCp } from './engine.js?v=1797400764';
import { store, download, gameToPgn } from './store.js?v=1797400764';
import { sfx } from './sound.js?v=1797400764';
import { parsePgnCollection, lichessStudyId } from './pgn.js?v=1797400764';
import { renderRecord, ratingSeries } from './record.js?v=1797400764';

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PLAYER = 'David';
const panel = $('#panel'), caption = $('#caption');

// ---------- state ----------
const app = {
  sheet: null, mode: 'play',
  settings: { whiteSide: 'metal', sound: true, speed: 1, token: '' },
  game: null, selected: null, thinking: false, busy: false,
  replay: null, review: null,
  openings: null, epd: null, classics: null,
};
let board, engine, analyst;

// ---------- boot ----------
(async function boot() {
  const saved = await store.get('settings'); if (saved) Object.assign(app.settings, saved);
  sfx.enabled = app.settings.sound;
  board = new BoardScene($('#stage'), { onSquare: sq => onSquare(sq) });
  applySides();
  board.animSpeed = app.settings.speed; window.__board = board;
  await board.init();
  engine = new Engine();
  $('#loading').remove();
  paintGrain();
  loadOpenings();
  const cur = await store.get('current');
  if (cur && !cur.over) resumeGame(cur); else newGame({ you: 'w', elo: (await store.get('lastElo')) || 1200 }, true);
  document.querySelectorAll('[data-sheet]').forEach(b => b.addEventListener('click', () => app.sheet === b.dataset.sheet ? closeSheet() : openSheet(b.dataset.sheet)));
  $('#home').onclick = closeSheet; $('#sheet-close').onclick = closeSheet; $('#scrim').onclick = closeSheet;
  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  window.addEventListener('pointerdown', () => sfx.unlock(), { once: true });
})();

// A single still tile of film grain, drawn once: one ink only, specks of the same dark grey at
// varying strength, laid over the board with plain blending. It never redraws when the view moves.
function paintGrain() {
  const n = 256, c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d'), img = g.createImageData(n, n), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.abs(Math.random() + Math.random() + Math.random() - 1.5) / 1.5;   // 0..1, most specks faint
    d[i] = d[i + 1] = d[i + 2] = 20; d[i + 3] = Math.round(v * 24);
  }
  g.putImageData(img, 0, 0);
  const el = $('#grain'); el.style.backgroundImage = `url(${c.toDataURL()})`;
  el.style.backgroundSize = `${n / Math.min(2, window.devicePixelRatio || 1)}px`;
}

async function loadOpenings() {
  const rows = await fetch('data/openings.json?v=1797400764').then(r => r.json());
  app.openings = rows.map(([eco, name, moves, epd]) => ({ eco, name, moves, epd }));
  app.epd = new Map(app.openings.map(o => [o.epd, o]));
  if (app.game) { updateOpening(); render(); }
}
const epdOf = fen => fen.split(' ').slice(0, 4).join(' ');

function applySides() {
  const w = app.settings.whiteSide, b = w === 'metal' ? 'wood' : 'metal';
  board.setSides({ w, b });
}
function saveSettings() { store.set('settings', app.settings); }

// ---------- navigation ----------
// The board is always the page. Everything else (library, record, settings, and the details of
// the game on the board) slides in as one sheet over it and closes back to the board.
const SHEET_TITLES = { library: 'Library', record: 'Record', settings: 'Settings' };
function openSheet(name) {
  app.sheet = name;
  $('#sheet').classList.add('open'); $('#sheet').setAttribute('aria-hidden', 'false');
  $('#scrim').hidden = false;
  panel.scrollTop = 0;
  render();
}
function closeSheet() {
  app.sheet = null;
  $('#sheet').classList.remove('open'); $('#sheet').setAttribute('aria-hidden', 'true');
  $('#scrim').hidden = true;
  render();
}
function render() {
  renderDock(); renderStatus();
  document.querySelectorAll('[data-sheet]').forEach(b => b.classList.toggle('on', b.dataset.sheet === app.sheet));
  if (!app.sheet) return;
  const title = SHEET_TITLES[app.sheet] || (app.mode === 'review' ? 'Review' : app.mode === 'replay' ? (app.replay?.kind === 'opening' ? 'Opening' : 'Game') : 'Moves');
  $('#sheet-title').textContent = title;
  if (app.sheet === 'library') return renderLibrary();
  if (app.sheet === 'record') return renderRecordView();
  if (app.sheet === 'settings') return renderSettings();
  if (app.mode === 'review') return reviewSheet();
  if (app.mode === 'replay') return replaySheet();
  return playSheet();
}

function renderDock() {
  const dock = $('#dock'); if (!dock) return;
  const b = (id, label, glyph, dis = false) => `<button id="${id}" title="${label}" aria-label="${label}"${dis ? ' disabled' : ''}>${glyph}</button>`;
  const sep = '<span class="sep"></span>';
  if (app.mode === 'review' && app.review) {
    const g = app.review;
    dock.innerHTML = b('d-x', 'Close review', '✕') + sep + b('d-first', 'Start', '⏮', g.idx < 0) + b('d-prev', 'Back', '◀', g.idx < 0)
      + b('d-next', 'Forward', '▶', g.idx >= g.moves.length - 1) + b('d-last', 'End', '⏭', g.idx >= g.moves.length - 1) + sep + b('d-flip', 'Turn the board', '⟲') + b('d-info', 'Details', '≡');
    $('#d-x').onclick = () => { app.mode = 'play'; app.review = null; closeSheetQuiet(); exitToGame(); render(); };
    $('#d-first').onclick = () => reviewGoto(-1); $('#d-prev').onclick = () => reviewGoto(g.idx - 1);
    $('#d-next').onclick = () => reviewGoto(g.idx + 1); $('#d-last').onclick = () => reviewGoto(g.moves.length - 1);
  } else if (app.mode === 'replay' && app.replay) {
    const r = app.replay;
    dock.innerHTML = b('d-x', 'Back to library', '✕') + sep + b('d-first', 'Start', '⏮', r.idx < 0) + b('d-prev', 'Back', '◀', r.idx < 0)
      + b('d-auto', autoplay ? 'Pause' : 'Play through', autoplay ? '❚❚' : '▷') + b('d-next', 'Forward', '▶', r.idx >= r.moves.length - 1)
      + b('d-last', 'End', '⏭', r.idx >= r.moves.length - 1) + sep + b('d-flip', 'Turn the board', '⟲') + b('d-info', 'Details', '≡');
    $('#d-x').onclick = () => { replayAuto(false); app.mode = 'play'; app.replay = null; exitToGameQuiet(); openSheet('library'); };
    $('#d-first').onclick = () => replayGoto(-1, true); $('#d-prev').onclick = () => replayGoto(r.idx - 1, true);
    $('#d-next').onclick = () => replayGoto(r.idx + 1); $('#d-last').onclick = () => replayGoto(r.moves.length - 1, true);
    $('#d-auto').onclick = () => replayAuto(!autoplay);
  } else {
    const g = app.game; if (!g) { dock.innerHTML = ''; return; }
    const yourTurn = g.chess.turn() === g.you;
    dock.innerHTML = b('d-new', 'New game', '＋') + b('d-undo', 'Take back', '↶', g.over) + b('d-hint', 'Hint', '?', g.over || !yourTurn)
      + b('d-resign', 'Resign', '⚑', g.over) + sep + b('d-flip', 'Turn the board', '⟲') + b('d-info', 'Moves', '≡');
    $('#d-new').onclick = () => newGameDialog(); $('#d-undo').onclick = takeback; $('#d-hint').onclick = hint; $('#d-resign').onclick = resign;
  }
  $('#d-flip').onclick = () => board.setOrientation(board.orientation === 'w' ? 'b' : 'w');
  $('#d-info').onclick = () => app.sheet === 'details' ? closeSheet() : openSheet('details');
}
function closeSheetQuiet() { app.sheet = null; $('#sheet').classList.remove('open'); $('#scrim').hidden = true; }

function renderStatus() {
  const el = $('#status'); if (!el) return;
  let main = '', sub = '';
  if (app.mode === 'review' && app.review) {
    const g = app.review, rv = g.review;
    const words = { blun: 'Blunder', mist: 'Mistake', inacc: 'Inaccuracy', best: 'Best move' };
    if (g.idx < 0) main = 'Review · start';
    else {
      const sb = g.startFen && g.startFen.split(' ')[1] === 'b', ply = g.idx + (sb ? 1 : 0);
      const m = rv?.moves[g.idx];
      main = `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'} ${g.moves[g.idx]}${m?.cls ? ' · ' + words[m.cls] : ''}`;
    }
    const bi = bestInfo(g);
    if (bi) sub = bi.kind === 'better' ? `Better was ${bi.san}, shown in green` : `Best here: ${bi.san}, shown in green`;
    if (!rv) sub = `Analysing… ${Math.round((analysing.get(g.id) || 0) * 100)}%`;
  } else if (app.mode === 'replay' && app.replay) {
    const r = app.replay;
    main = r.idx < 0 ? 'Start' : `${Math.floor((r.idx) / 2) + 1}${r.idx % 2 ? '…' : '.'} ${r.moves[r.idx]}`;
  } else if (app.game) {
    const g = app.game, c = g.chess, yourTurn = c.turn() === g.you;
    main = g.over ? `${g.termination} · ${g.result}` : app.thinking ? 'Stockfish is thinking…'
      : yourTurn ? (c.inCheck() ? 'Check. Your move.' : 'Your move.') : (c.inCheck() ? 'Check.' : 'Stockfish to move.');
    sub = g.opening ? g.opening.name : '';
  }
  el.innerHTML = `${esc(main)}${sub ? `<span class="o">${esc(sub)}</span>` : ''}`;
}

// ---------- play ----------
function newGame({ you = 'w', elo = 1200, startFen = null, label = null }, quiet = false) {
  const c = new Chess(startFen || undefined);
  if (you === 'random') you = Math.random() < 0.5 ? 'w' : 'b';
  app.game = {
    id: 'g' + Date.now().toString(36), date: Date.now(), chess: c, startFen, you, elo,
    hints: 0, takebacks: 0, over: false, result: '*', termination: '', opening: null, label,
  };
  app.mode = 'play'; app.selected = null;
  board.setOrientation(you, quiet);
  board.setPosition(c);
  store.set('lastElo', elo);
  persistCurrent(); updateOpening(); render(); setCaption();
  if (c.turn() !== you) setTimeout(engineMove, 600);
}

async function resumeRecorded(id) {
  if (app.game && app.game.id === id && !app.game.over) { app.mode = 'play'; app.review = null; closeSheetQuiet(); exitToGame(); render(); return; }
  const r = await store.getGame(id); if (!r || (r.result && r.result !== '*')) return;
  persistCurrent();                                   // the game you leave stays in the record too
  app.review = null; closeSheetQuiet();
  resumeGame({ ...r, over: false, result: '*', termination: '', hints: r.hints || 0, takebacks: r.takebacks || 0 });
  persistCurrent();
}

function resumeGame(cur) {
  const c = new Chess(cur.startFen || undefined);
  for (const m of cur.moves) c.move(m);
  app.game = { ...cur, chess: c };
  app.mode = 'play';
  board.setOrientation(cur.you, true);
  board.setPosition(c);
  const h = c.history({ verbose: true }); const last = h[h.length - 1];
  board.highlight({ last, check: checkSquare(c) });
  updateOpening(); render(); setCaption();
  if (c.turn() !== cur.you && !c.isGameOver()) setTimeout(engineMove, 700);
}

// The game in progress is saved after every move, both as "current" (to resume after a reload)
// and in the record, marked unfinished until it ends, so no game is ever lost or cut short.
function persistCurrent() {
  const g = app.game; if (!g) return;
  const { chess, ...rest } = g;
  store.set('current', { ...rest, moves: chess.history() });
  if (!g.over && chess.history().length) store.putGame(recordOf(g));
}

function exitToGame() {
  if (!app.game) return newGame({ you: 'w', elo: 1200 });
  app.mode = 'play'; app.replay = null; app.review = null; app.selected = null;
  board.setOrientation(app.game.you);
  board.setPosition(app.game.chess);
  const h = app.game.chess.history({ verbose: true });
  board.highlight({ last: h[h.length - 1], check: checkSquare(app.game.chess) });
  setCaption();
  if (!app.game.over && app.game.chess.turn() !== app.game.you) setTimeout(engineMove, 500);
}

function checkSquare(c) {
  if (!c.inCheck()) return null;
  for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === c.turn()) return p.square;
  return null;
}

function setCaption(text) {
  if (text != null) { caption.textContent = text; return; }
  const g = app.game; if (!g) return;
  const lvl = levelName(g.elo);
  const opp = `Stockfish ${g.elo}${lvl ? ' · ' + lvl : ''}`;
  const [w, b] = g.you === 'w' ? [PLAYER, opp] : [opp, PLAYER];
  const n = Math.floor(g.chess.history().length / 2) + 1;
  caption.textContent = `${w} — ${b} · move ${n}` + (g.over ? ` · ${g.result}` : '');
}

function updateOpening() {
  const g = app.game; if (!g || !app.epd) return;
  const c = new Chess(g.startFen || undefined); let found = null;
  for (const m of g.chess.history()) { c.move(m); const o = app.epd.get(epdOf(c.fen())); if (o) found = o; }
  if (found) g.opening = { eco: found.eco, name: found.name };
}

function onSquare(sq) {
  if (app.mode === 'review' || app.mode === 'replay') return;
  const g = app.game; if (!g || g.over || app.thinking || app.busy) return;
  const c = g.chess; if (c.turn() !== g.you) return;
  const moves = app.selected ? c.moves({ square: app.selected, verbose: true }) : [];
  const hit = moves.filter(m => m.to === sq);
  if (hit.length) {
    if (hit.length > 1 || hit[0].promotion) return askPromotion(p => playerMove({ from: app.selected, to: sq, promotion: p }));
    return playerMove({ from: app.selected, to: sq });
  }
  const piece = c.get(sq);
  if (piece && piece.color === g.you) {
    app.selected = sq;
    const ms = c.moves({ square: sq, verbose: true });
    const seen = new Set();
    board.highlight({ selected: sq, targets: ms.filter(m => !seen.has(m.to) && seen.add(m.to)).map(m => ({ to: m.to, capture: !!m.captured })), last: lastMove(c), check: checkSquare(c) });
  } else {
    app.selected = null; board.highlight({ last: lastMove(c), check: checkSquare(c) });
  }
}
const lastMove = c => { const h = c.history({ verbose: true }); return h[h.length - 1]; };

function askPromotion(cb) {
  modal(`<h2>Promote to</h2><div class="promo">
    ${[['q', 'Queen'], ['r', 'Rook'], ['b', 'Bishop'], ['n', 'Knight']].map(([k, n]) => `<button data-p="${k}">${n}</button>`).join('')}
  </div>`, s => s.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { closeModal(); cb(b.dataset.p); }));
}

async function playerMove(m) {
  app.selected = null;
  await doMove(m);
  if (!app.game.over) engineMove();
}

async function doMove(m) {
  const g = app.game, c = g.chess;
  if (app.busy) return null;
  let mv; try { mv = c.move(m); } catch { return null; }
  persistCurrent();
  app.busy = true;
  board.highlight({ last: mv });
  render(); setCaption();
  await board.animateMove(mv, { promoteTo: mv.promotion });
  app.busy = false;
  if (app.mode !== 'play' || app.game !== g) {                                     // left the game mid-move
    updateOpening(); persistCurrent();
    if (c.isGameOver() && !g.over) await finishGame();
    return mv;
  }
  board.reconcile(c);
  board.highlight({ last: mv, check: checkSquare(c) });
  updateOpening(); persistCurrent(); render();
  if (c.isGameOver()) await finishGame();
  return mv;
}

// Only one engine move can be in flight, and it is only played if the position is still the one
// the engine was asked about (no takeback, new game or other move happened meanwhile).
async function engineMove() {
  const g = app.game; if (!g || g.over || app.mode !== 'play' || app.thinking || app.busy) return;
  const c = g.chess; if (c.turn() === g.you) return;
  app.thinking = true; render();
  const fen = c.fen(), t0 = performance.now();
  const legal = c.moves({ verbose: true }).map(m => m.from + m.to + (m.promotion || ''));
  let uci = null;
  try { uci = await engine.play(fen, g.elo, legal); } catch {}
  const wait = 450 - (performance.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  app.thinking = false;
  if (app.game !== g || g.over || c.fen() !== fen) { render(); return; }
  if (app.mode !== 'play') { render(); return; }            // picked up again when you return to the game
  if (!uci || !legal.includes(uci)) uci = legal[0];
  await doMove({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}

async function finishGame(resigned = false) {
  const g = app.game, c = g.chess;
  g.over = true;
  if (resigned) { g.result = g.you === 'w' ? '0-1' : '1-0'; g.termination = `${PLAYER} resigned`; }
  else if (c.isCheckmate()) { g.result = c.turn() === 'w' ? '0-1' : '1-0'; g.termination = 'Checkmate'; }
  else { g.result = '1/2-1/2'; g.termination = c.isStalemate() ? 'Stalemate' : c.isThreefoldRepetition() ? 'Threefold repetition' : c.isInsufficientMaterial() ? 'Insufficient material' : 'Fifty-move rule'; }
  const record = recordOf(g);
  await store.putGame(record);
  await store.set('current', { ...record, over: true });
  setCaption(); render();
  if (c.isCheckmate() && app.mode === 'play') await board.topple(checkSquare(c) || kingSquare(c, c.turn()));
  const youWon = (g.result === '1-0' && g.you === 'w') || (g.result === '0-1' && g.you === 'b');
  const word = g.result === '1/2-1/2' ? 'Draw' : youWon ? 'You won' : 'You lost';
  modal(`<h2>${word}</h2><p class="mute">${esc(g.termination)} · ${g.result}</p>
    <p class="small mute">The game is saved. A review runs now, so you can see where it turned.</p>
    <div class="row" style="margin-top:14px"><button class="btn fill" id="m-review">Review game</button><button class="btn" id="m-new">New game</button></div>`,
    s => { $('#m-review', s).onclick = () => { closeModal(); openReview(record.id); }; $('#m-new', s).onclick = () => { closeModal(); newGameDialog(); }; });
  analyseGame(record.id);
}
function kingSquare(c, color) { for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square; }

function recordOf(g) {
  const opp = 'Stockfish ' + g.elo;
  return {
    id: g.id, date: g.date, you: g.you, elo: g.elo, startFen: g.startFen,
    white: g.you === 'w' ? PLAYER : opp, black: g.you === 'b' ? PLAYER : opp,
    whiteElo: g.you === 'b' ? g.elo : undefined, blackElo: g.you === 'w' ? g.elo : undefined,
    moves: g.chess.history(), result: g.result, termination: g.termination,
    opening: g.opening, hints: g.hints, takebacks: g.takebacks, review: null,
  };
}

function takeback() {
  const g = app.game; if (!g || g.over || app.thinking || app.busy) return;
  const c = g.chess; if (!c.history().length) return;
  c.undo(); if (c.turn() !== g.you && c.history().length) c.undo();
  g.takebacks++;
  board.setPosition(c);
  board.highlight({ last: lastMove(c), check: checkSquare(c) });
  updateOpening(); persistCurrent(); render(); setCaption();
  if (c.turn() !== g.you) setTimeout(engineMove, 400);
}

async function hint() {
  const g = app.game; if (!g || g.over || app.thinking || app.busy || g.chess.turn() !== g.you) return;
  app.thinking = true; render();
  const r = await engine.analyse(g.chess.fen(), { movetime: 900 });
  app.thinking = false; g.hints++; persistCurrent();
  const from = r.best.slice(0, 2), to = r.best.slice(2, 4);
  app.selected = from;
  board.highlight({ selected: from, targets: [{ to, capture: !!g.chess.get(to) }], last: lastMove(g.chess), check: checkSquare(g.chess) });
  render();
}

function resign() {
  const g = app.game; if (!g || g.over) return;
  modal(`<h2>Resign this game?</h2><div class="row" style="margin-top:12px"><button class="btn fill" id="m-y">Resign</button><button class="btn" id="m-n">Keep playing</button></div>`,
    s => { $('#m-y', s).onclick = () => { closeModal(); finishGame(true); }; $('#m-n', s).onclick = closeModal; });
}

function newGameDialog(opts = {}) {
  let you = opts.you || app.game?.you || 'w', elo = opts.elo || app.game?.elo || 1200;
  const startFen = opts.startFen || null;
  modal(`<h2>New game</h2>
    ${opts.label ? `<p class="small mute">From: ${esc(opts.label)}</p>` : ''}
    <h3>Play as</h3><div class="seg" id="ng-col">${[['w', 'White'], ['b', 'Black'], ['random', 'Random']].map(([k, n]) => `<button data-c="${k}">${n}</button>`).join('')}</div>
    <h3>Opponent strength</h3>
    <div class="spread"><span class="big" id="ng-elo"></span><span class="mute" id="ng-lvl"></span></div>
    <input type="range" id="ng-range" min="${MIN_ELO}" max="${MAX_ELO}" step="10">
    <div class="chips">${LEVELS.map(l => `<button class="chip" data-e="${l.elo}">${l.label}</button>`).join('')}</div>
    <p class="small mute">Ratings are approximate. Above 1320 Stockfish limits its own strength; below that it plays shallow and slips like a learner. “Magnus” is set near his classical rating; full strength is far beyond any human.</p>
    <div class="row" style="margin-top:14px"><button class="btn fill" id="ng-go">Start</button><button class="btn" id="ng-x">Cancel</button></div>`, s => {
    const upd = () => {
      $('#ng-elo', s).textContent = elo; $('#ng-lvl', s).textContent = levelName(elo) || '';
      $('#ng-range', s).value = elo;
      s.querySelectorAll('[data-c]').forEach(b => b.classList.toggle('on', b.dataset.c === you));
      s.querySelectorAll('[data-e]').forEach(b => b.classList.toggle('on', +b.dataset.e === elo));
    };
    s.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { you = b.dataset.c; upd(); });
    s.querySelectorAll('[data-e]').forEach(b => b.onclick = () => { elo = +b.dataset.e; upd(); });
    $('#ng-range', s).oninput = e => { elo = +e.target.value; upd(); };
    $('#ng-go', s).onclick = () => { closeModal(); if (app.mode !== 'play') { replayAuto(false); app.mode = 'play'; app.replay = null; app.review = null; } closeSheetQuiet(); newGame({ you, elo, startFen, label: opts.label }); };
    $('#ng-x', s).onclick = closeModal;
    upd();
  });
}

function movesHtml(sans, cur = -1, tags = [], startBlack = false, startNo = 1) {
  let h = '<div class="moves">';
  const list = startBlack ? [null, ...sans] : sans;
  for (let i = 0; i < list.length; i += 2) {
    h += `<span class="n">${startNo + i / 2}.</span>`;
    for (const j of [i, i + 1]) {
      const real = startBlack ? j - 1 : j;
      if (j >= list.length) { h += '<span></span>'; continue; }
      if (list[j] == null) { h += '<span class="m mute">…</span>'; continue; }
      const t = tags[real] ? `<i class="tag ${tags[real]}"></i>` : '';
      h += `<span class="m${real === cur ? ' cur' : ''}" data-i="${real}">${esc(list[j])}${t}</span>`;
    }
  }
  return h + '</div>';
}

function playSheet() {
  const g = app.game; if (!g) return;
  const c = g.chess, startBlack = g.startFen && g.startFen.split(' ')[1] === 'b';
  panel.innerHTML = `
    <div class="small mute">${esc(g.you === 'w' ? 'White' : 'Black')} against Stockfish ${g.elo}${levelName(g.elo) ? ' · ' + levelName(g.elo) : ''}</div>
    ${g.opening ? `<div class="opening">${g.opening.eco} · ${esc(g.opening.name)}</div>` : ''}
    ${g.over ? `<div class="row" style="margin:10px 0"><button class="btn fill" id="p-review">Review this game</button></div>` : ''}
    <div style="margin-top:10px">${c.history().length ? movesHtml(c.history(), -1, [], startBlack, g.startFen ? +g.startFen.split(' ')[5] : 1) : '<p class="small mute">No moves yet.</p>'}</div>`;
  if (g.over) $('#p-review').onclick = () => openReview(g.id);
  panel.scrollTop = panel.scrollHeight;
}

// ---------- review ----------
const analysing = new Map(); // id -> progress 0..1
async function analyseGame(id, force = false) {
  const g = await store.getGame(id); if (!g || (g.review && !force) || analysing.has(id)) return;
  analyst = analyst || new Engine();
  analysing.set(id, 0);
  const c = new Chess(g.startFen || undefined);
  const fens = [c.fen()]; const verbose = [];
  for (const m of g.moves) { verbose.push(c.move(m)); fens.push(c.fen()); }
  const evals = [], bests = [];
  for (let i = 0; i < fens.length; i++) {
    const pos = new Chess(fens[i]);
    if (pos.isCheckmate()) { evals.push(pos.turn() === 'w' ? -10000 : 10000); bests.push(null); }
    else if (pos.isDraw() || pos.isStalemate()) { evals.push(0); bests.push(null); }
    else {
      const r = await analyst.analyse(fens[i], { depth: 13 });
      evals.push(evalToCp(r.lines[0] || { cp: 0 }, pos.turn() === 'w'));
      let san = null; try { san = new Chess(fens[i]).move({ from: r.best.slice(0, 2), to: r.best.slice(2, 4), promotion: r.best[4] }).san; } catch {}
      bests.push(san);
    }
    analysing.set(id, (i + 1) / fens.length);
    if (app.mode === 'review' && app.review?.id === id && i % 3 === 0) render();
  }
  const moves = verbose.map((mv, i) => {
    const white = mv.color === 'w';
    const before = winPct(white ? evals[i] : -evals[i]), after = winPct(white ? evals[i + 1] : -evals[i + 1]);
    const loss = Math.max(0, before - after);
    const cls = loss >= 15 ? 'blun' : loss >= 10 ? 'mist' : loss >= 5 ? 'inacc' : (bests[i] === mv.san ? 'best' : '');
    return { acc: moveAccuracy(before, after), loss, cls, best: bests[i] };
  });
  const side = col => {
    const ms = moves.filter((_, i) => verbose[i].color === col); if (!ms.length) return null;
    const mean = ms.reduce((a, m) => a + m.acc, 0) / ms.length;
    const harm = ms.length / ms.reduce((a, m) => a + 1 / Math.max(m.acc, 1), 0);
    return { accuracy: Math.round((mean + harm) / 2 * 10) / 10,
      inacc: ms.filter(m => m.cls === 'inacc').length, mist: ms.filter(m => m.cls === 'mist').length, blun: ms.filter(m => m.cls === 'blun').length };
  };
  g.review = { evals, moves, w: side('w'), b: side('b'), depth: 13 };
  await store.putGame(g);
  analysing.delete(id);
  if (app.review?.id === id) { g.idx = app.review.idx ?? g.moves.length - 1; app.review = g; render(); const c = reviewChessAt(g, g.idx); board.highlight({ last: lastMove(c), check: checkSquare(c), best: bestMarks(g) }); }
}

async function openReview(id) {
  const g = await store.getGame(id); if (!g) return;
  closeSheetQuiet();
  app.mode = 'review'; app.review = g; g.idx = g.moves.length - 1;
  board.setOrientation(g.you);
  reviewGoto(g.idx, true);
  if (!g.review) analyseGame(id);
  render();
}
function reviewChessAt(g, idx) { const c = new Chess(g.startFen || undefined); for (let i = 0; i <= idx; i++) c.move(g.moves[i]); return c; }
// Stepping through a game. A new step while a move is still animating first snaps that move to
// its end, so two animations never overlap; after every step the board is checked against the
// position so no piece can be left behind or doubled.
let navSeq = 0;
// What the green arrow shows in review: if the move just played was not the engine's choice, the
// move that should have been played instead; otherwise the best move in the position now shown.
function bestInfo(g) {
  const rv = g.review; if (!rv) return null;
  const cur = rv.moves[g.idx];
  if (cur && cur.best && cur.best !== g.moves[g.idx] && cur.cls && cur.cls !== 'best') {
    try { const m = new Chess(reviewChessAt(g, g.idx - 1).fen()).move(cur.best); return { from: m.from, to: m.to, san: cur.best, kind: 'better' }; } catch {}
  }
  const nb = rv.moves[g.idx + 1]?.best;
  if (nb) { try { const m = new Chess(reviewChessAt(g, g.idx).fen()).move(nb); return { from: m.from, to: m.to, san: nb, kind: 'next' }; } catch {} }
  return null;
}
function bestMarks(g) { const b = bestInfo(g); return b ? { from: b.from, to: b.to } : null; }

async function reviewGoto(idx, instant = false) {
  const g = app.review; if (!g) return;
  const seq = ++navSeq;
  if (app.busy) { board.finishTweens(); app.busy = false; instant = true; }
  idx = Math.max(-1, Math.min(g.moves.length - 1, idx));
  if (!instant && idx === g.idx + 1) {
    const c = reviewChessAt(g, g.idx); const mv = c.move(g.moves[idx]);
    g.idx = idx; render();
    app.busy = true; await board.animateMove(mv, { promoteTo: mv.promotion });
    if (seq !== navSeq) return;
    app.busy = false;
    board.reconcile(c);
    board.highlight({ last: mv, check: checkSquare(c), best: bestMarks(g) });
  } else {
    const c = reviewChessAt(g, idx); g.idx = idx;
    board.syncTo(c);
    board.reconcile(c);
    board.highlight({ last: lastMove(c), check: checkSquare(c), best: bestMarks(g) });
    render();
  }
  setCaption(`${g.white} — ${g.black} · ${new Date(g.date).toLocaleDateString()} · ${g.result}`);
}

function evalChart(evals, cur, tags, onPick) {
  const W = 320, H = 90, n = evals.length - 1 || 1;
  const y = cp => H - winPct(Math.max(-1500, Math.min(1500, cp))) / 100 * H;
  let d = `M0,${H} `; evals.forEach((e, i) => d += `L${(i / n * W).toFixed(1)},${y(e).toFixed(1)} `); d += `L${W},${H} Z`;
  const dots = tags.map((t, i) => t === 'blun' || t === 'mist' ? `<circle cx="${((i + 1) / n * W).toFixed(1)}" cy="${y(evals[i + 1]).toFixed(1)}" r="2.6" fill="${t === 'blun' ? '#b3412f' : '#d46f2b'}"/>` : '').join('');
  const cx = ((cur + 1) / n * W).toFixed(1);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" id="evalchart"><rect width="${W}" height="${H}" fill="#2a2a2a"/>
    <path d="${d}" fill="#f4f4f1"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#8b8b85" stroke-width=".5" stroke-dasharray="2 3"/>
    ${dots}<line x1="${cx}" x2="${cx}" y1="0" y2="${H}" stroke="#d46f2b" stroke-width="1"/></svg>`;
}

function reviewSheet() {
  const g = app.review; if (!g) return;
  const rv = g.review, prog = analysing.get(g.id);
  const you = g.you, opp = you === 'w' ? 'b' : 'w';
  const tags = rv ? rv.moves.map(m => m.cls) : [];
  const cur = rv && g.idx >= 0 ? rv.moves[g.idx] : null;
  const mvSan = g.idx >= 0 ? g.moves[g.idx] : null;
  const words = { blun: 'Blunder', mist: 'Mistake', inacc: 'Inaccuracy', best: 'Best move' };
  const startBlack = g.startFen && g.startFen.split(' ')[1] === 'b';
  panel.innerHTML = `
    <div class="small mute">${esc(g.white)} — ${esc(g.black)} · ${g.result} · ${esc(g.termination || '')}</div>
    ${g.opening ? `<div class="opening">${g.opening.eco} · ${esc(g.opening.name)}</div>` : ''}
    ${rv ? `
      <div class="stats" style="margin-top:12px">
        <div><div class="k">Your accuracy</div><div class="v">${rv[you]?.accuracy ?? '–'}%</div></div>
        <div><div class="k">Stockfish ${g.elo}</div><div class="v">${rv[opp]?.accuracy ?? '–'}%</div></div>
        <div><div class="k">Blunders · mistakes</div><div class="v">${rv[you]?.blun ?? 0} · ${rv[you]?.mist ?? 0}</div></div>
        <div><div class="k">Inaccuracies</div><div class="v">${rv[you]?.inacc ?? 0}</div></div>
      </div>
      <div style="margin-top:12px">${evalChart(rv.evals, g.idx, tags)}</div>`
    : `<p class="small mute" style="margin-top:12px">Analysing with Stockfish… ${Math.round((prog || 0) * 100)}%</p><div class="bar"><i style="width:${(prog || 0) * 100}%"></i></div>`}
    <div class="row" style="margin:12px 0 4px">${g.result === '*' ? '<button class="btn fill" id="r-resume">Continue this game</button>' : ''}<button class="btn ghost" id="r-play">Play from here</button><button class="btn ghost" id="r-pgn">Export PGN</button></div>
    <h3>Moves</h3>${movesHtml(g.moves, g.idx, tags, startBlack, g.startFen ? +g.startFen.split(' ')[5] : 1)}`;
  $('#r-play').onclick = () => newGameDialog({ startFen: reviewChessAt(g, g.idx).fen(), label: `Your game, after ${g.idx + 1} plies`, you: g.you, elo: g.elo });
  if ($('#r-resume')) $('#r-resume').onclick = () => resumeRecorded(g.id);
  $('#r-pgn').onclick = () => download(`orbital-${g.id}.pgn`, gameToPgn(g), 'application/x-chess-pgn');
  panel.querySelectorAll('.moves .m[data-i]').forEach(el => el.onclick = () => reviewGoto(+el.dataset.i, true));
  const ch = $('#evalchart'); if (ch) ch.onclick = e => { const r = ch.getBoundingClientRect(); reviewGoto(Math.round((e.clientX - r.left) / r.width * (g.moves.length)) - 1, true); };
  panel.querySelector('.m.cur')?.scrollIntoView({ block: 'nearest' });
}

// ---------- library ----------
const lib = { tab: 'games', q: '' };
async function getClassics() {
  if (!app.classics) app.classics = (await fetch('data/games.json?v=1797400764').then(r => r.json())).map((g, i) => ({ ...g, id: 'c' + i }));
  return app.classics;
}
async function renderLibrary() {
  const classics = await getClassics();
  if (!app.imported) { app.imported = []; store.allLib().then(l => { app.imported = l; if (app.sheet === 'library') renderLibrary(); }); }
  const imported = app.imported;
  const q = lib.q.toLowerCase();
  let body = '';
  if (lib.tab === 'openings') {
    if (!app.openings) body = '<p class="mute">Loading openings…</p>';
    else {
      const hits = app.openings.filter(o => !q || o.name.toLowerCase().includes(q) || o.eco.toLowerCase().startsWith(q) || o.moves.toLowerCase().includes(q));
      body = `<p class="small mute">${hits.length} of ${app.openings.length} named openings (Lichess opening list, CC0).</p><div class="list">` +
        hits.slice(0, 150).map((o, i) => `<button class="item" data-o="${app.openings.indexOf(o)}"><span class="t">${o.eco} · ${esc(o.name)}</span><span class="s">${esc(o.moves)}</span></button>`).join('') +
        (hits.length > 150 ? `<p class="small mute">Showing 150. Search to narrow it down.</p>` : '') + '</div>';
    }
  } else if (lib.tab === 'games') {
    const all = [...classics, ...imported];
    const match = g => !q || [g.title, g.white, g.black, g.event, g.date, g.collection].join(' ').toLowerCase().includes(q);
    const groups = {};
    for (const g of all.filter(match)) (groups[g.collection] ||= []).push(g);
    body = Object.entries(groups).map(([col, gs]) => `<h3>${esc(col)} · ${gs.length}</h3><div class="list">` + gs.map(g => `
      <button class="item" data-g="${g.id}"><span class="t">${g.title ? esc(g.title) + ' · ' : ''}${esc(g.white)} — ${esc(g.black)}</span>
      <span class="s">${esc([g.event, g.site, (g.date || '').slice(0, 4)].filter(x => x && !x.includes('?')).join(', '))} · ${g.result && g.result !== '*' ? g.result : '—'} · ${Math.ceil(g.moves.length / 2)} moves</span></button>`).join('') + '</div>').join('') || '<p class="mute">Nothing matches.</p>';
  } else {
    body = `<p class="small mute">Add games to the library. Paste PGN text (one or many games), choose a .pgn file, or give a Lichess study link and every chapter comes in.</p>
      <h3>Lichess study</h3><div class="row"><input type="text" id="imp-url" placeholder="https://lichess.org/study/…"><button class="btn" id="imp-study">Import</button></div>
      <h3>PGN file</h3><input type="file" id="imp-file" accept=".pgn,text/plain">
      <h3>Paste PGN</h3><textarea id="imp-text" placeholder="[Event &quot;…&quot;]&#10;1. e4 e5 …"></textarea>
      <div class="row" style="margin-top:8px"><input type="text" id="imp-col" placeholder="Collection name (optional)"><button class="btn" id="imp-go">Add</button></div>
      <p class="status small" id="imp-msg"></p>
      ${imported.length ? `<h3>Imported · ${imported.length}</h3><div class="row"><button class="btn ghost" id="imp-clear">Remove all imported</button></div>` : ''}`;
  }
  panel.innerHTML = `
    <div class="seg" style="margin-bottom:10px">${[['games', 'Games'], ['openings', 'Openings'], ['import', 'Import']].map(([k, n]) => `<button data-t="${k}" class="${lib.tab === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    ${lib.tab !== 'import' ? `<input type="search" id="lib-q" placeholder="${lib.tab === 'openings' ? 'Search name, ECO or moves' : 'Search players, events, years'}" value="${esc(lib.q)}">` : ''}
    <div id="lib-body" style="margin-top:10px">${body}</div>`;
  panel.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { lib.tab = b.dataset.t; lib.q = ''; renderLibrary(); });
  const qi = $('#lib-q'); if (qi) { qi.oninput = e => { lib.q = e.target.value; clearTimeout(qi._t); qi._t = setTimeout(async () => { const pos = qi.selectionStart; await renderLibrary(); const n = $('#lib-q'); n.focus(); n.setSelectionRange(pos, pos); }, 160); }; }
  panel.querySelectorAll('[data-o]').forEach(b => b.onclick = () => {
    const o = app.openings[+b.dataset.o];
    openReplay({ title: `${o.eco} · ${o.name}`, white: '', black: '', moves: o.moves.split(' '), startFen: null, kind: 'opening' });
  });
  panel.querySelectorAll('[data-g]').forEach(b => b.onclick = () => {
    const g = [...classics, ...imported].find(x => x.id === b.dataset.g);
    openReplay({ ...g, kind: 'game' });
  });
  if (lib.tab === 'import') wireImport();
}

function wireImport() {
  const msg = t => $('#imp-msg').textContent = t;
  const save = async (games, col) => {
    let n = 0;
    for (const g of games) { await store.putLib({ ...g, id: 'i' + Date.now().toString(36) + (n++), collection: col || g.collection || 'Imported' }); }
    app.imported = await store.allLib();
    msg(`Added ${n} game${n === 1 ? '' : 's'}. Find them under Games.`);
  };
  $('#imp-go').onclick = async () => {
    try { const games = parsePgnCollection($('#imp-text').value, $('#imp-col').value || 'Imported'); if (!games.length) return msg('No games found in that text.'); await save(games, $('#imp-col').value); } catch (e) { msg(e.message); }
  };
  $('#imp-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const games = parsePgnCollection(await f.text(), f.name.replace(/\.pgn$/i, '')); await save(games, $('#imp-col').value || f.name.replace(/\.pgn$/i, '')); } catch (er) { msg(er.message); }
  };
  $('#imp-study').onclick = async () => {
    const id = lichessStudyId($('#imp-url').value); if (!id) return msg('That does not look like a Lichess study link.');
    msg('Fetching the study from Lichess…');
    try {
      const r = await fetch(`https://lichess.org/api/study/${id}.pgn`); if (!r.ok) throw new Error('Lichess said ' + r.status + '. Is the study public?');
      const txt = await r.text(); const games = parsePgnCollection(txt, 'Lichess study');
      const col = games[0]?.studyName || ('Lichess study ' + id);
      await save(games, $('#imp-col').value || col);
    } catch (e) { msg(e.message); }
  };
  const clr = $('#imp-clear'); if (clr) clr.onclick = async () => { for (const g of await store.allLib()) await store.delLib(g.id); app.imported = []; renderLibrary(); };
}

// ---------- replay ----------
let autoplay = null;
function openReplay(item) {
  closeSheetQuiet(); replayAuto(false);
  app.mode = 'replay';
  app.replay = { ...item, idx: -1 };
  board.setOrientation('w');
  board.setPosition(new Chess(item.startFen || undefined));
  setCaption(item.kind === 'opening' ? item.title : [item.title || `${item.white} — ${item.black}`, item.site, (item.date || '').slice(0, 4)].filter(x => x && !String(x).includes('?')).join(', '));
  render();
  if (item.kind === 'opening') setTimeout(() => replayAuto(true), 500);
}
function replayChessAt(r, idx) { const c = new Chess(r.startFen || undefined); for (let i = 0; i <= idx; i++) c.move(r.moves[i]); return c; }
async function replayGoto(idx, instant = false) {
  const r = app.replay; if (!r) return;
  const seq = ++navSeq;
  if (app.busy) { board.finishTweens(); app.busy = false; instant = true; }
  idx = Math.max(-1, Math.min(r.moves.length - 1, idx));
  if (!instant && idx === r.idx + 1) {
    const c = replayChessAt(r, r.idx); const mv = c.move(r.moves[idx]);
    r.idx = idx; render();
    app.busy = true; await board.animateMove(mv, { promoteTo: mv.promotion });
    if (seq !== navSeq) return;
    app.busy = false;
    board.reconcile(c);
    board.highlight({ last: mv, check: checkSquare(c) });
    if (c.isCheckmate() && idx === r.moves.length - 1) board.topple(checkSquare(c));
  } else {
    const c = replayChessAt(r, idx); r.idx = idx;
    board.syncTo(c); board.reconcile(c); board.highlight({ last: lastMove(c), check: checkSquare(c) });
    render();
  }
  if (app.settings.token) masters();
}
function replayAuto(on) {
  clearInterval(autoplay); autoplay = null;
  if (on) autoplay = setInterval(() => {
    const r = app.replay; if (!r || app.mode !== 'replay') return replayAuto(false);
    if (r.idx >= r.moves.length - 1) { replayAuto(false); render(); return; }
    if (!app.busy) replayGoto(r.idx + 1);
  }, 1300 / app.settings.speed);
  render();
}
function replaySheet() {
  const r = app.replay; if (!r) return;
  const startBlack = r.startFen && r.startFen.split(' ')[1] === 'b';
  panel.innerHTML = `
    <div>${esc(r.title || '')}</div>
    ${r.kind === 'game' ? `<div class="small mute">${esc(r.white)} — ${esc(r.black)}${r.event ? ' · ' + esc(r.event) : ''}${r.date ? ' · ' + esc(r.date.replace(/\.\?\?/g, '')) : ''}${r.result && r.result !== '*' ? ' · ' + r.result : ''}</div>` : ''}
    <div class="row" style="margin-top:8px"><button class="btn fill" id="x-play">${r.kind === 'opening' ? 'Practise vs Stockfish' : 'Play from here'}</button></div>
    <div id="masters"></div>
    <h3>Moves</h3>${movesHtml(r.moves, r.idx, [], startBlack, r.startFen ? +r.startFen.split(' ')[5] : 1)}`;
  $('#x-play').onclick = () => { replayAuto(false); const c = replayChessAt(r, r.idx); newGameDialog({ startFen: r.idx < 0 && !r.startFen ? null : c.fen(), label: r.title || `${r.white} — ${r.black}`, you: c.turn() }); };
  panel.querySelectorAll('.moves .m[data-i]').forEach(el => el.onclick = () => replayGoto(+el.dataset.i, true));
  panel.querySelector('.m.cur')?.scrollIntoView({ block: 'nearest' });
  if (app.settings.token) masters(true);
}
function exitToGameQuiet() {
  // the library keeps the board for browsing; the game resumes when Play is chosen
  board.setPosition(app.game.chess);
  board.setOrientation(app.game.you);
  board.highlight({ last: lastMove(app.game.chess), check: checkSquare(app.game.chess) });
  setCaption();
}

// Lichess masters database (needs your own Lichess token, set in Settings)
const mastersCache = new Map();
async function masters(cachedOnly = false) {
  const el = $('#masters'); if (!el || !app.replay) return;
  const fen = replayChessAt(app.replay, app.replay.idx).fen();
  let data = mastersCache.get(fen);
  if (!data && cachedOnly) { el.innerHTML = '<h3>Masters</h3><p class="small mute">Loading…</p>'; }
  if (!data) {
    try {
      const r = await fetch(`https://explorer.lichess.ovh/masters?fen=${encodeURIComponent(fen)}&topGames=8`, { headers: { Authorization: 'Bearer ' + app.settings.token } });
      if (!r.ok) throw new Error(r.status === 401 ? 'Lichess refused the token.' : 'Lichess said ' + r.status);
      data = await r.json(); mastersCache.set(fen, data);
    } catch (e) { if ($('#masters')) $('#masters').innerHTML = `<h3>Masters</h3><p class="small mute">${esc(e.message)}</p>`; return; }
  }
  const box = $('#masters'); if (!box) return;
  const tot = m => m.white + m.draws + m.black;
  box.innerHTML = `<h3>Masters database</h3>${data.moves.length ? `<table><tr><th>Move</th><th class="r">Games</th><th class="r">W / D / B</th></tr>` +
    data.moves.slice(0, 8).map(m => `<tr><td>${esc(m.san)}</td><td class="r">${tot(m).toLocaleString()}</td><td class="r">${Math.round(m.white / tot(m) * 100)} / ${Math.round(m.draws / tot(m) * 100)} / ${Math.round(m.black / tot(m) * 100)}</td></tr>`).join('') + '</table>' : '<p class="small mute">No master games reach this position.</p>'}
    ${data.topGames?.length ? `<h3>Top games here</h3><div class="list">` + data.topGames.map(t => `<button class="item" data-mg="${t.id}"><span class="t">${esc(t.white.name)} — ${esc(t.black.name)}</span><span class="s">${t.year} · ${t.winner === 'white' ? '1-0' : t.winner === 'black' ? '0-1' : '½-½'}</span></button>`).join('') + '</div>' : ''}`;
  box.querySelectorAll('[data-mg]').forEach(b => b.onclick = async () => {
    try {
      const r = await fetch(`https://explorer.lichess.ovh/masters/pgn/${b.dataset.mg}`, { headers: { Authorization: 'Bearer ' + app.settings.token } });
      const g = parsePgnCollection(await r.text(), 'Masters')[0]; if (g) openReplay({ ...g, kind: 'game' });
    } catch {}
  });
}

// ---------- record ----------
async function renderRecordView() {
  const games = await store.allGames();
  renderRecord(panel, games, {
    open: id => openReview(id),
    exportJson: async () => {
      const data = { app: 'Orbital Chess', exported: new Date().toISOString(), games: await store.allGames(), library: await store.allLib(), settings: { ...app.settings, token: undefined } };
      download(`orbital-chess-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1));
    },
    exportPgn: async () => download(`orbital-chess-games-${new Date().toISOString().slice(0, 10)}.pgn`, (await store.allGames()).map(gameToPgn).join('\n'), 'application/x-chess-pgn'),
    importJson: async file => {
      const d = JSON.parse(await file.text());
      for (const g of d.games || []) await store.putGame(g);
      for (const g of d.library || []) await store.putLib(g);
      app.imported = await store.allLib();
      renderRecordView();
    },
    analyse: id => analyseGame(id),
    analysing,
  });
}

// ---------- settings ----------
function renderSettings() {
  const s = app.settings;
  panel.innerHTML = `
    <h3>Materials</h3>
    <div class="seg" id="st-side"><button data-s="metal">Aluminium is White</button><button data-s="wood">Wood is White</button></div>
    <h3>Animation speed</h3>
    <div class="seg" id="st-speed">${[[0.6, 'Slow'], [1, 'Normal'], [1.6, 'Quick']].map(([v, n]) => `<button data-v="${v}">${n}</button>`).join('')}</div>
    <h3>Sound</h3>
    <div class="seg" id="st-sound"><button data-v="1">On</button><button data-v="0">Off</button></div>
    <h3>Masters database</h3>
    <p class="small mute">The Lichess masters explorer now needs a personal token. Create one at lichess.org/account/oauth/token (no scopes needed) and paste it here. It stays in this browser only and is left out of exports.</p>
    <input type="password" id="st-token" placeholder="lip_…" value="${esc(s.token)}">
    <h3>Your data</h3>
    <p class="small mute">Games, reviews and imports live in this browser. Use Record → Export to keep a copy or move it to another device.</p>
    <div class="row"><button class="btn ghost" id="st-wipe">Erase all games</button></div>
    <div class="rule"></div>
    <p class="small mute">Pieces: Orbital set by daviddavid. Engine: Stockfish 19 (GPLv3) via stockfish.js. Openings: lichess-org/chess-openings (CC0). Fischer games: mainlines from the curso-r/chess package.</p>`;
  const mark = () => {
    panel.querySelectorAll('#st-side [data-s]').forEach(b => b.classList.toggle('on', b.dataset.s === s.whiteSide));
    panel.querySelectorAll('#st-speed [data-v]').forEach(b => b.classList.toggle('on', +b.dataset.v === s.speed));
    panel.querySelectorAll('#st-sound [data-v]').forEach(b => b.classList.toggle('on', !!+b.dataset.v === s.sound));
  };
  panel.querySelectorAll('#st-side [data-s]').forEach(b => b.onclick = () => {
    s.whiteSide = b.dataset.s; saveSettings(); applySides(); mark();
    // redraw whatever is on the board in the new materials
    const c = app.mode === 'review' ? reviewChessAt(app.review, app.review.idx) : app.mode === 'replay' ? replayChessAt(app.replay, app.replay.idx) : app.game.chess;
    board.setPosition(c);
    board.highlight({ last: lastMove(c), check: checkSquare(c) });
  });
  panel.querySelectorAll('#st-speed [data-v]').forEach(b => b.onclick = () => { s.speed = +b.dataset.v; board.animSpeed = s.speed; saveSettings(); mark(); });
  panel.querySelectorAll('#st-sound [data-v]').forEach(b => b.onclick = () => { s.sound = !!+b.dataset.v; sfx.enabled = s.sound; saveSettings(); mark(); });
  $('#st-token').onchange = e => { s.token = e.target.value.trim(); saveSettings(); };
  $('#st-wipe').onclick = () => modal(`<h2>Erase every saved game?</h2><p class="small mute">This cannot be undone. Export first if you want a copy.</p>
    <div class="row" style="margin-top:12px"><button class="btn fill" id="m-y">Erase</button><button class="btn" id="m-n">Cancel</button></div>`, sh => {
      $('#m-y', sh).onclick = async () => { for (const g of await store.allGames()) await store.delGame(g.id); closeModal(); renderSettings(); };
      $('#m-n', sh).onclick = closeModal;
    });
  mark();
}

// ---------- modal ----------
function modal(html, wire) {
  const m = $('#modal'); m.hidden = false; const s = $('.sheet', m); s.innerHTML = html; wire && wire(s);
  // the tap that opened the modal (e.g. on the board, for a promotion) also fires a click right
  // after; ignore that one, or the modal closes the instant it appears
  const opened = performance.now();
  m.onclick = e => { if (e.target === m && performance.now() - opened > 500) closeModal(); };
}
function closeModal() { $('#modal').hidden = true; }

// installed-app support (offline, opens without browser bars); skipped where not allowed
try { if ('serviceWorker' in navigator && location.protocol === 'https:' && !location.hostname.endsWith('claude.ai') && !location.hostname.includes('claudeusercontent')) { navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
    // when a newer version takes over, reload once so the app shows it straight away
    let reloaded = false; const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded) { reloaded = true; location.reload(); } }); } } catch {}

window.__app = app; // handy for debugging in the console
window.__dbg = { onSquare, doMove, takeback, openReview, openReplay, newGame, finishGame, openSheet, closeSheet, reviewGoto, replayGoto, replayAuto };
