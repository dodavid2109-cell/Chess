import { Chess } from '/home/claude/chess/vendor/chess.js';
import fs from 'fs';
function strip(t){ // remove comments and variations
  t=t.replace(/\{[^}]*\}/g,' ').replace(/;[^\n]*/g,' ');
  let out='',d=0; for(const ch of t){ if(ch==='(')d++; else if(ch===')')d--; else if(d===0) out+=ch; } return out.replace(/\$\d+/g,' ').replace(/[!?]+/g,'');
}
function parse(file, collection){
  const txt=fs.readFileSync(file,'utf8').replace(/\r/g,'');
  const games=txt.split(/\n(?=\[Event )/).map(s=>s.trim()).filter(Boolean);
  const res=[];
  for(const g of games){
    const tags={}; g.replace(/^\[(\w+) "(.*)"\]$/gm,(_,k,v)=>tags[k]=v);
    const body=strip(g.replace(/^\[.*\]$/gm,''));
    const c=new Chess(); const toks=body.split(/\s+/).map(x=>x.replace(/^\d+\.+/,'')).filter(x=>x && !/^\d+$/.test(x) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(x));
    for(const t of toks){ try{ c.move(t); }catch(e){ throw new Error(`${file} ${tags.White}-${tags.Black}: illegal ${t} after ${c.history().length} plies`);} }
    const mate=c.isCheckmate();
    res.push({collection, title:tags.Title||'', white:tags.White, black:tags.Black, event:tags.Event, site:(tags.Site||'').startsWith('http')?'':tags.Site, date:tags.Date, result:tags.Result, eco:tags.ECO||'', moves:c.history(), mate});
  }
  return res;
}
const classics=parse('/home/claude/gamesrc/classics.pgn','Classics');
for(const g of classics) console.log(g.title.padEnd(40), g.result, g.moves.length, g.mate?'MATE':'', g.moves.slice(-1)[0]);
const fischer=parse('/home/claude/ext/rchess/inst/m60mg.pgn','Fischer: My 60 Memorable Games');
fischer.forEach((g,i)=>{ g.title=`Game ${i+1}`; if(g.white==='Fischer') g.white='Robert James Fischer'; if(g.black==='Fischer') g.black='Robert James Fischer'; });
console.log('fischer', fischer.length, 'mates', fischer.filter(g=>g.mate).length);
fs.writeFileSync('/home/claude/chess/data/games.json', JSON.stringify([...classics,...fischer]));
