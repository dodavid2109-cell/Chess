import fs from 'fs';
const all = JSON.parse(fs.readFileSync('/home/claude/chess/data/games.json','utf8'));
const classics = all.filter(g=>!g.collection.startsWith('Fischer'));
const ours = all.filter(g=>g.collection.startsWith('Fischer'));
const theirs = JSON.parse(fs.readFileSync('/tmp/fischer60.json','utf8'));
const useTheirs = new Set([7,15,16,27,37]);   // ours was cut short or followed a side line
const out = ours.map((o,i)=>{
  const n=i+1, t=theirs[i];
  const sameGame = n !== 13;                   // the other copy's no. 13 is a different Fischer–Gligoric game
  const moves = useTheirs.has(n) ? t.moves : o.moves;
  const result = n === 13 ? '1-0' : t.tags.Result;
  const g = { ...o, moves, result, mate: false };
  if (sameGame) { g.event = t.tags.Event || o.event; g.site = (t.tags.Site||'').replace(/\s+[A-Z]{3}$/,'') || o.site; g.date = t.tags.Date || o.date; if (t.tags.ECO) g.eco = t.tags.ECO; }
  return g;
});
fs.writeFileSync('/home/claude/chess/data/games.json', JSON.stringify([...classics, ...out]));
console.log('wrote', classics.length + out.length);
