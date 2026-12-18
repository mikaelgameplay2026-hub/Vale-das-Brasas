// Vale das Brasas MULTIPLAYER - servidor sem dependências. Rode: node server.js
// Tem 1 "Mundo Aberto" (todos entram) e servidores privados criados pelos jogadores (com ou sem senha, limite de jogadores).
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||3000,HX=32768,TAM=65536*16,MAXC=+process.env.MAX_CONEXOES||300,PUB_MAX=+process.env.MAX_PUBLICO||100;
const FILE=path.join(__dirname,'mundos.json'),clients=new Set();let seq=0;
const hs=(salt,s)=>crypto.createHash('sha256').update(salt+s).digest('hex');
const mk=(id,nome,max,pub,senha)=>{const salt=crypto.randomBytes(8).toString('hex');return{id,nome,max,publico:!!pub,seed:(Math.random()*1e8|0)+1,salt,hash:senha?hs(salt,senha):'',vilas:[{codigo:'INIC',nome:'Vila Inicial',cor:'#ffd23f',x:HX,y:HX}],objs:[],criada:Date.now(),ult:Date.now()}};
const W=new Map();try{for(const w of JSON.parse(fs.readFileSync(FILE)).salas)W.set(w.id,w)}catch{}
W.forEach(w=>w.host=null);
if(!W.has('ABERTO'))W.set('ABERTO',mk('ABERTO','Mundo Aberto',PUB_MAX,1));W.get('ABERTO').max=PUB_MAX;
let st;const salvar=()=>{clearTimeout(st);st=setTimeout(()=>fs.writeFile(FILE,JSON.stringify({salas:[...W.values()]}),()=>{}),2000)};
const OK=/^(index\.html|manifest\.webmanifest|sw\.js|icon-\d+\.png)$/,MT={'.html':'text/html; charset=utf-8','.png':'image/png','.js':'text/javascript','.webmanifest':'application/manifest+json'};
const srv=http.createServer((q,r)=>{
  const u=decodeURIComponent(q.url.split('?')[0]);if(u==='/health'){r.end('ok');return}
  const f=u==='/'?'index.html':u.slice(1);
  if(!OK.test(f)){r.writeHead(404);r.end('404');return}
  fs.readFile(path.join(__dirname,f),(e,d)=>{r.writeHead(e?404:200,{'Content-Type':MT[path.extname(f)]||'text/plain'});r.end(d||'404')});
});
const clean=(s,n)=>String(s||'').replace(/[<>]/g,'').replace(/\s+/g,' ').trim().slice(0,n);
const players=w=>[...clients].filter(c=>c.w===w&&c.p),inRoom=w=>[...clients].filter(c=>c.w===w);
function frame(op,pl){const n=pl.length;let h;if(n<126)h=Buffer.from([128|op,n]);else if(n<65536){h=Buffer.alloc(4);h[0]=128|op;h[1]=126;h.writeUInt16BE(n,2)}else{h=Buffer.alloc(10);h[0]=128|op;h[1]=127;h.writeBigUInt64BE(BigInt(n),2)}return Buffer.concat([h,pl])}
function send(c,pl,op=1){if(!c.s.destroyed)c.s.write(frame(op,Buffer.isBuffer(pl)?pl:Buffer.from(pl)))}
const tx=(c,o)=>send(c,JSON.stringify(o)),all=o=>{const t=JSON.stringify(o);clients.forEach(c=>send(c,t))};
const joined=(w,o,except)=>{const t=JSON.stringify(o);players(w).forEach(c=>c!==except&&send(c,t))};
const vl=w=>{const ps=players(w);return w.vilas.map(v=>({...v,online:ps.filter(c=>c.p.vila===v.codigo).length}))};
const lista=w=>{const o={t:'lista',vilas:vl(w)};inRoom(w).forEach(c=>tx(c,o))};
const salasInfo=()=>[...W.values()].map(w=>({id:w.id,nome:w.nome,max:w.max,publico:w.publico,senha:!!w.hash,online:players(w).length})).sort((a,b)=>b.publico-a.publico||b.online-a.online);
const allSalas=()=>all({t:'salas',salas:salasInfo()});
function novaPos(w){for(let i=0;i<400;i++){const a=Math.random()*6.2832,r=70+Math.random()*220,x=HX+Math.round(Math.cos(a)*r),y=HX+Math.round(Math.sin(a)*r);if(w.vilas.every(v=>Math.hypot(v.x-x,v.y-y)>60))return[x,y]}return[HX+300+w.vilas.length*70,HX]}
function spawn(v){const R=n=>Math.round((Math.random()-.5)*2*n);return v.codigo==='INIC'?{x:(v.x+R(7))*16+8,y:(v.y+1)*16+8}:{x:(v.x+R(2))*16+8,y:(v.y+4)*16+8}}
function msg(c,t){
  let m;try{m=JSON.parse(t)}catch{return}
  const now=Date.now(),w=c.w;
  if(m.t==='criar_sala'&&!c.p){
    if(c.cs&&now-c.cs<5000)return;c.cs=now;
    if([...W.values()].filter(x=>!x.publico).length>=40)return tx(c,{t:'erro',msg:'Limite de servidores atingido.'});
    const nome=clean(m.nome,24);if(!nome)return tx(c,{t:'erro',msg:'Dê um nome ao servidor.'});
    const senha=String(m.senha||'').slice(0,20),max=Math.max(2,Math.min(30,(m.max|0)||8));
    let id;do{id=Array.from({length:5},()=>'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.random()*31|0]).join('')}while(W.has(id));
    W.set(id,mk(id,nome,max,0,senha));salvar();tx(c,{t:'sala_criada',id});allSalas();
  }else if(m.t==='sala'&&!c.p){
    const x=W.get(String(m.id));if(!x)return tx(c,{t:'erro',msg:'Servidor não encontrado.'});
    if(x.hash){if(++c.tent>8){c.s.destroy();return}if(hs(x.salt,String(m.senha||''))!==x.hash)return tx(c,{t:'erro',msg:'Senha incorreta.'})}
    if(players(x).length>=x.max)return tx(c,{t:'erro',msg:'Servidor cheio ('+x.max+' jogadores).'});
    c.w=x;tx(c,{t:'sala_ok',id:x.id,nome:x.nome,max:x.max,vilas:vl(x)});
  }else if(m.t==='sair_sala'&&!c.p)c.w=null;
  else if(m.t==='entrar'&&!c.p&&w){
    if(players(w).length>=w.max)return tx(c,{t:'erro',msg:'Servidor cheio ('+w.max+' jogadores).'});
    const nome=clean(m.nome,14)||'Aventureiro';let n=nome,i=2;
    while(players(w).some(x=>x.p.nome===n))n=nome.slice(0,12)+' '+i++;
    let v;
    if(m.modo==='criar'){
      if(w.vilas.length>=60)return tx(c,{t:'erro',msg:'O mundo está cheio de vilas. Entre em uma existente.'});
      let cod;do{cod=Array.from({length:4},()=>'ABCDEFGHJKMNPQRSTUVWXYZ'[Math.random()*23|0]).join('')}while(w.vilas.some(x=>x.codigo===cod));
      const [x,y]=novaPos(w);
      v={codigo:cod,nome:clean(m.vilaNome,20)||'Vila de '+n,cor:/^#[0-9a-f]{6}$/i.test(m.cor)?m.cor:'#ff7a1a',x,y};
      w.vilas.push(v);salvar();
    }else{
      v=w.vilas.find(x=>x.codigo===String(m.codigo||'').toUpperCase());
      if(!v)return tx(c,{t:'erro',msg:'Vila não encontrada. Confira o código.'});
    }
    c.p={id:++seq,nome:n,skin:Math.max(0,Math.min(3,m.skin|0)),vila:v.codigo,...spawn(v),w:0};c.t0=now;c.tc=0;c.to=0;
    if(!w.host||!players(w).some(x=>x.p.id===w.host))w.host=c.p.id;
    tx(c,{t:'welcome',host:w.host,id:c.p.id,vila:v.codigo,agora:now,seed:w.seed,sala:{id:w.id,nome:w.nome,max:w.max},vilas:vl(w),players:players(w).map(x=>x.p),objs:w.objs});
    joined(w,{t:'entrou',p:c.p},c);lista(w);allSalas();
  }else if(c.p&&m.t==='mover'){
    const dt=Math.max(.02,Math.min(1,(now-c.t0)/1000)),p=c.p,max=220*dt+16;c.t0=now;
    let dx=(+m.x||0)-p.x,dy=(+m.y||0)-p.y;const d=Math.hypot(dx,dy);if(d>max){dx*=max/d;dy*=max/d}
    p.x=Math.max(0,Math.min(TAM,p.x+dx));p.y=Math.max(0,Math.min(TAM,p.y+dy));p.w=m.w?1:0;c.dirty=1;
  }else if(c.p&&m.t==='chat'){
    const texto=clean(m.texto,80);if(!texto||now-c.tc<700)return;c.tc=now;joined(w,{t:'chat',id:c.p.id,texto});
  }else if(c.p&&m.t==='obj'){
    const o=m.o||{};if(!/^[a-z]{2,12}$/.test(String(o.t))||o.t==='flag'||now-c.to<60)return;c.to=now;
    const x=o.x|0,y=o.y|0;
    if(Math.abs(x-HX)>3000||Math.abs(y-HX)>3000||w.objs.length>=4000||w.objs.some(q=>q.x===x&&q.y===y&&q.t===o.t))return;
    const q={t:o.t,x,y,vr:o.vr|0};w.objs.push(q);salvar();joined(w,{t:'obj',o:q},c);
  }else if(c.p&&m.t==='mobs'&&c.p.id===w.host&&Array.isArray(m.m)&&m.m.length<200){
    joined(w,{t:'mobs',m:m.m},c);
  }else if(c.p&&m.t==='rel'){
    const k=String(m.k);if(!['hit','dmg','loot'].includes(k)||JSON.stringify(m.v||{}).length>120)return;
    if(k!=='hit'&&c.p.id!==w.host)return;if(k==='hit'&&m.to!=='host')return;
    const tid=m.to==='host'?w.host:+m.to,tc=players(w).find(x=>x.p.id===tid);
    if(tc&&tc!==c)tx(tc,{t:'rel',from:c.p.id,k,v:m.v||{}});
  }
}
function parse(c){
  for(;;){
    const b=c.buf;if(b.length<2)return;
    const op=b[0]&15,fin=b[0]&128;let len=b[1]&127,o=2;
    if(len===126){if(b.length<4)return;len=b.readUInt16BE(2);o=4}
    else if(len===127){if(b.length<10)return;len=Number(b.readBigUInt64BE(2));o=10}
    if(!(b[1]&128)||len>16384){c.s.destroy();return}
    if(b.length<o+4+len)return;
    const k=b.subarray(o,o+4),pl=Buffer.from(b.subarray(o+4,o+4+len));
    for(let i=0;i<len;i++)pl[i]^=k[i&3];
    c.buf=b.subarray(o+4+len);
    if(op===8){c.s.end();return}
    if(op===9){send(c,pl,10);continue}
    if(op===10){c.alive=true;continue}
    if(op===1||op===0){c.frag.push(pl);if(fin){const t=Buffer.concat(c.frag).toString();c.frag=[];if(Date.now()-c.wt>=1000){c.wt=Date.now();c.n=0}if(++c.n>80){c.s.destroy();return}msg(c,t)}}
  }
}
function sair(c){if(!clients.delete(c))return;const w=c.w;if(w){if(c.p){joined(w,{t:'saiu',id:c.p.id});w.ult=Date.now();if(c.p.id===w.host){const n=players(w)[0];w.host=n?n.p.id:null;joined(w,{t:'host',id:w.host})}}lista(w)}allSalas()}
srv.on('upgrade',(q,s)=>{
  const k=q.headers['sec-websocket-key'];
  if(!k||clients.size>=MAXC){s.destroy();return}
  s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+crypto.createHash('sha1').update(k+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');
  s.setNoDelay(true);
  const c={s,buf:Buffer.alloc(0),frag:[],alive:true,p:null,w:null,tent:0,n:0,wt:Date.now()};clients.add(c);
  s.on('data',d=>{c.buf=Buffer.concat([c.buf,d]);parse(c)});
  s.on('close',()=>sair(c));s.on('error',()=>s.destroy());
  tx(c,{t:'salas',salas:salasInfo()});
});
setInterval(()=>{const g=new Map();clients.forEach(c=>{if(c.p&&c.dirty){c.dirty=0;const p=c.p;(g.get(c.w)||g.set(c.w,[]).get(c.w)).push([p.id,Math.round(p.x),Math.round(p.y),p.w])}});g.forEach((e,w)=>joined(w,{t:'estado',p:e}))},100);
setInterval(()=>clients.forEach(c=>{if(!c.alive){c.s.destroy();return}c.alive=false;send(c,Buffer.alloc(0),9)}),20000);
setInterval(()=>{let ch=0;for(const[id,w]of W)if(!w.publico&&!players(w).length&&Date.now()-w.ult>7*864e5){W.delete(id);ch=1}if(ch){salvar();allSalas()}},36e5);
srv.listen(PORT,()=>console.log('Vale das Brasas MULTIPLAYER rodando em http://localhost:'+PORT));
