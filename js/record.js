// The Record view: your results, an estimated rating, accuracy over time, openings, and data export.
import { levelName } from './engine.js?v=1797357576';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const score = g => g.result === '1/2-1/2' ? 0.5 : ((g.result === '1-0') === (g.you === 'w') ? 1 : 0);

// An Elo estimate built from your results against Stockfish's set ratings.
export function ratingSeries(games) {
  let r = 800; const out = [];
  games.forEach((g, i) => {
    const k = i < 10 ? 48 : i < 30 ? 32 : 20;
    const e = 1 / (1 + Math.pow(10, (g.elo - r) / 400));
    r = Math.max(100, r + k * (score(g) - e));
    out.push({ r: Math.round(r), date: g.date });
  });
  return out;
}

function lineChart(vals, { min, max, h = 90, color = '#161616', dots = true } = {}) {
  const W = 320, H = h, n = Math.max(1, vals.length - 1);
  if (!vals.length) return '';
  min ??= Math.min(...vals); max ??= Math.max(...vals); if (max - min < 1) { max += 10; min -= 10; }
  const x = i => vals.length === 1 ? W / 2 : i / n * W, y = v => H - 8 - (v - min) / (max - min) * (H - 16);
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}"><line x1="0" x2="${W}" y1="${H - 0.5}" y2="${H - 0.5}" stroke="#dcdcd6"/>
    <path d="${d}" fill="none" stroke="${color}" stroke-width="1.4"/>
    ${dots && vals.length < 60 ? vals.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2" fill="${color}"/>`).join('') : ''}
    <text x="0" y="10" font-size="9" fill="#8b8b85">${Math.round(max)}</text><text x="0" y="${H - 11}" font-size="9" fill="#8b8b85">${Math.round(min)}</text></svg>`;
}

export function renderRecord(panel, games, h) {
  const done = games.filter(g => g.result && g.result !== '*');
  const w = done.filter(g => score(g) === 1).length, d = done.filter(g => score(g) === 0.5).length, l = done.length - w - d;
  const series = ratingSeries(done);
  const est = series.length ? series[series.length - 1].r : null;
  const reviewed = done.filter(g => g.review && g.review[g.you]);
  const acc = reviewed.map(g => g.review[g.you].accuracy);
  const avgAcc = acc.length ? (acc.reduce((a, b) => a + b, 0) / acc.length).toFixed(1) : '–';
  const blunders = reviewed.map(g => g.review[g.you].blun);
  const recent = reviewed.slice(-10), recentBl = recent.length ? (recent.reduce((a, g) => a + g.review[g.you].blun, 0) / recent.length).toFixed(1) : '–';

  // by level band
  const bands = {};
  for (const g of done) { const b = Math.floor(g.elo / 200) * 200; (bands[b] ||= { w: 0, d: 0, l: 0 }); const s = score(g); s === 1 ? bands[b].w++ : s === 0.5 ? bands[b].d++ : bands[b].l++; }
  // by opening and colour
  const ops = {};
  for (const g of done) { if (!g.opening) continue; const k = (g.you === 'w' ? 'W · ' : 'B · ') + g.opening.name.split(':')[0]; (ops[k] ||= { n: 0, s: 0 }); ops[k].n++; ops[k].s += score(g); }
  const opRows = Object.entries(ops).sort((a, b) => b[1].n - a[1].n).slice(0, 12);

  panel.innerHTML = `<h2>Record</h2>
    ${done.length ? `
    <div class="stats">
      <div><div class="k">Estimated rating</div><div class="v">${est ?? '–'}</div></div>
      <div><div class="k">Games</div><div class="v">${done.length}</div></div>
      <div><div class="k">Won · drawn · lost</div><div class="v">${w} · ${d} · ${l}</div></div>
      <div><div class="k">Average accuracy</div><div class="v">${avgAcc}${acc.length ? '%' : ''}</div></div>
    </div>
    <p class="small mute">The estimate starts at 800 and moves with each result against Stockfish's set rating, like an Elo rating.</p>
    <h3>Estimated rating over time</h3>${lineChart(series.map(s => s.r))}
    ${acc.length > 1 ? `<h3>Accuracy per game</h3>${lineChart(acc, { min: 0, max: 100 })}` : ''}
    ${blunders.length > 1 ? `<h3>Blunders per game · last ten average ${recentBl}</h3>${lineChart(blunders, { min: 0, color: '#b3412f' })}` : ''}
    <h3>By opponent strength</h3><table><tr><th>Stockfish</th><th class="r">W</th><th class="r">D</th><th class="r">L</th></tr>
      ${Object.entries(bands).sort((a, b) => a[0] - b[0]).map(([b, r]) => `<tr><td>${b}–${+b + 199}</td><td class="r">${r.w}</td><td class="r">${r.d}</td><td class="r">${r.l}</td></tr>`).join('')}</table>
    ${opRows.length ? `<h3>Your openings</h3><table><tr><th>Opening</th><th class="r">Games</th><th class="r">Score</th></tr>
      ${opRows.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${v.n}</td><td class="r">${Math.round(v.s / v.n * 100)}%</td></tr>`).join('')}</table>` : ''}
    ` : '<p class="mute">No finished games yet. Play one and it shows up here, with a review.</p>'}
    <h3>Games</h3><div class="list">
      ${[...games].reverse().map(g => `<button class="item" data-id="${g.id}">
        <span class="t">${new Date(g.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · ${g.you === 'w' ? 'White' : 'Black'} vs ${g.elo}${levelName(g.elo) ? ' ' + levelName(g.elo) : ''} · ${g.result === '*' ? 'unfinished' : score(g) === 1 ? 'Won' : score(g) === 0.5 ? 'Draw' : 'Lost'}</span>
        <span class="s">${g.opening ? esc(g.opening.name) + ' · ' : ''}${Math.ceil(g.moves.length / 2)} moves${g.review && g.review[g.you] ? ` · ${g.review[g.you].accuracy}% accuracy` : h.analysing.has(g.id) ? ' · reviewing…' : ' · not reviewed'}</span></button>`).join('')}
    </div>
    <h3>Export</h3>
    <p class="small mute">Download everything (games, reviews, imported library) as one file, or your games as PGN for any chess program.</p>
    <div class="row"><button class="btn" id="rc-json">Export all (.json)</button><button class="btn" id="rc-pgn">Games (.pgn)</button></div>
    <div class="row" style="margin-top:8px"><label class="btn ghost" style="display:inline-block">Import .json<input type="file" id="rc-imp" accept=".json,application/json" hidden></label></div>`;
  panel.querySelectorAll('[data-id]').forEach(b => b.onclick = () => h.open(b.dataset.id));
  panel.querySelector('#rc-json').onclick = h.exportJson;
  panel.querySelector('#rc-pgn').onclick = h.exportPgn;
  panel.querySelector('#rc-imp').onchange = e => e.target.files[0] && h.importJson(e.target.files[0]);
}
