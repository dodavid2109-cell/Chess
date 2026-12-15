import { Chess } from '/home/claude/chess/vendor/chess.js';
import fs from 'fs';
const out=[];
for (const f of ['a','b','c','d','e']) {
  const lines=fs.readFileSync(`/home/claude/ext/chess-openings/${f}.tsv`,'utf8').trim().split('\n').slice(1);
  for (const l of lines) { const [eco,name,pgn]=l.split('\t'); const c=new Chess(); c.loadPgn(pgn);
    const epd=c.fen().split(' ').slice(0,4).join(' '); out.push([eco,name,c.history().join(' '),epd]); }
}
fs.writeFileSync('/home/claude/chess/data/openings.json', JSON.stringify(out));
console.log(out.length);
