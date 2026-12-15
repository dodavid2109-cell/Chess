// Reads one or many games from PGN text: keeps the main line, drops comments and side lines.
import { Chess } from 'chess.js';

function strip(t) {
  t = t.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');
  let out = '', d = 0;
  for (const ch of t) { if (ch === '(') d++; else if (ch === ')') d = Math.max(0, d - 1); else if (d === 0) out += ch; }
  return out.replace(/\$\d+/g, ' ').replace(/[!?]+/g, '');
}

export function parsePgnCollection(text, collection = 'Imported') {
  text = text.replace(/\r/g, '').trim();
  if (!text) return [];
  const games = [], errors = [];
  for (const g of splitGames(text)) {
    const tags = {}; g.replace(/^\s*\[(\w+)\s+"(.*)"\]\s*$/gm, (_, k, v) => tags[k] = v);
    const body = strip(g.replace(/^\s*\[.*\]\s*$/gm, ''));
    const start = tags.FEN || null;
    let c; try { c = new Chess(start || undefined); } catch { errors.push('bad FEN'); continue; }
    const toks = body.split(/\s+/).map(x => x.replace(/^\d+\.+/, '')).filter(x => x && !/^\d+$/.test(x) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(x));
    let ok = true;
    for (const t of toks) { try { c.move(t); } catch { ok = false; break; } }
    if (!ok && !c.history().length) { errors.push(`${tags.White || '?'} — ${tags.Black || '?'}`); continue; }
    const studyName = tags.StudyName || (tags.Event && tags.Event.includes(':') ? tags.Event.split(':')[0].trim() : '');
    games.push({
      collection, studyName,
      title: tags.ChapterName || (tags.Event && tags.Event.includes(':') ? tags.Event.split(':').slice(1).join(':').trim() : ''),
      white: tags.White || '?', black: tags.Black || '?', event: tags.Event || '', site: (tags.Site || '').startsWith('http') ? '' : (tags.Site || ''),
      date: tags.Date || tags.UTCDate || '', result: tags.Result || '*', eco: tags.ECO || '',
      startFen: start, moves: c.history(),
    });
  }
  if (!games.length && errors.length) throw new Error('Could not read any game from that text.');
  return games;
}

function splitGames(text) {
  // split at every [Event or at a tag block that follows movetext
  const lines = text.split('\n'), games = []; let cur = [], inMoves = false;
  for (const l of lines) {
    const isTag = /^\s*\[\w+\s+".*"\]\s*$/.test(l);
    if (isTag && inMoves) { games.push(cur.join('\n')); cur = []; inMoves = false; }
    if (!isTag && l.trim()) inMoves = true;
    cur.push(l);
  }
  if (cur.join('').trim()) games.push(cur.join('\n'));
  return games;
}

export function lichessStudyId(url) {
  const m = String(url).match(/lichess\.org\/study\/([A-Za-z0-9]{8})/);
  return m ? m[1] : (/^[A-Za-z0-9]{8}$/.test(String(url).trim()) ? String(url).trim() : null);
}
