/* Matchday Arcade · online play
   Rooms, guests, chat and live multiplayer for all five games.
   Backend: Firebase Realtime Database when firebase-config.js is filled in,
   otherwise a same-device demo (several tabs of one browser) so the page still works.
   Relies on the arcade page's globals: PLAYERS, CLUBS, COUNTRIES, COACHES, COND, resolve, buildDeck, cardHTML, ... and window.CC. */
(function(){
'use strict';
const q=id=>document.getElementById(id);
const E=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const clone=o=>o==null?null:JSON.parse(JSON.stringify(o));
const arr=x=>Array.isArray(x)?x.filter(v=>v!=null):(x&&typeof x==="object"?Object.keys(x).sort((a,b)=>a-b).map(k=>x[k]):[]);
const ls={get(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}};
const ss={get(k,d){try{const v=sessionStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}},set(k,v){try{sessionStorage.setItem(k,JSON.stringify(v));}catch(e){}}};
const pushKey=()=>Date.now().toString(36).padStart(9,"0")+Math.random().toString(36).slice(2,6);

/* ================= Network backends ================= */
const CFG=window.FIREBASE_CONFIG||null;
const WANT_FIREBASE=!!(CFG&&CFG.apiKey&&CFG.databaseURL)&&!/[?&]local=1/.test(location.search);
const SDK="https://cdn.jsdelivr.net/npm/firebase@10.12.2/";
function loadScript(src){ return new Promise((res,rej)=>{ const s=document.createElement("script"); s.src=src; s.onload=res; s.onerror=()=>rej(new Error("Could not load "+src)); document.head.appendChild(s); }); }

function FirebaseNet(){
  firebase.initializeApp(CFG);
  const auth=firebase.auth(), db=firebase.database();
  let off=0; db.ref(".info/serverTimeOffset").on("value",s=>off=s.val()||0);
  let user=null;
  const ready=new Promise(res=>auth.onAuthStateChanged(u=>{user=u;res();}));
  auth.getRedirectResult().catch(()=>{});
  return {
    kind:"firebase",
    uid:()=>user&&user.uid,
    auth:{ready,signedIn:()=>!!user,user:()=>user,canGoogle:true,
      guest:()=>auth.signInAnonymously().then(r=>{user=r.user;}),
      google:()=>{ const p=new firebase.auth.GoogleAuthProvider();
        return auth.signInWithPopup(p).then(r=>{user=r.user;}).catch(e=>{ if(/popup|environment/.test(e.code||"")) return auth.signInWithRedirect(p); throw e; }); },
      signOut:()=>auth.signOut().then(()=>{user=null;})},
    now:()=>Date.now()+off,
    get:p=>db.ref(p).get().then(s=>s.val()),
    set:(p,v)=>db.ref(p).set(clone(v)),
    update:(p,o)=>db.ref(p).update(clone(o)),
    remove:p=>db.ref(p).remove(),
    push:(p,v)=>{ const r=db.ref(p).push(); r.set(clone(v)); return r.key; },
    on:(p,cb)=>{ const r=db.ref(p), f=s=>cb(s.val()); r.on("value",f); return ()=>r.off("value",f); },
    onChild:(p,cb)=>{ const r=db.ref(p).limitToLast(80), f=s=>cb(s.key,s.val()); r.on("child_added",f); return ()=>r.off("child_added",f); },
    presenceAt:(p,on,off)=>{ const TS=firebase.database.ServerValue.TIMESTAMP, fix=o=>{ const r={}; for(const k in o) r[k]=o[k]==="__TS__"?TS:o[k]; return r; };
      const c=db.ref(".info/connected"), f=s=>{ if(s.val()){ db.ref(p).onDisconnect().update(fix(off)); db.ref(p).update(fix(on)); } }; c.on("value",f);
      return ()=>{ c.off("value",f); db.ref(p).onDisconnect().cancel(); }; },
    presence:(p)=>{ const c=db.ref(".info/connected"), f=s=>{ if(s.val()){ db.ref(p).onDisconnect().set(false); db.ref(p).set(true); } }; c.on("value",f); return ()=>{ c.off("value",f); db.ref(p).onDisconnect().cancel(); }; },
    tx:(p,fn)=>db.ref(p).transaction(fn).then(r=>({committed:r.committed,val:r.snapshot.val()})),
    top:(p,child,n,asc)=>{ const r=db.ref(p).orderByChild(child); return (asc?r.limitToFirst(n):r.limitToLast(n)).get().then(s=>s.val()); },
  };
}

function LocalNet(){
  const KEY="arcade-localdb-v1";
  const bc=("BroadcastChannel" in window)?new BroadcastChannel("arcade-localdb"):null;
  let uid=sessionStorage.getItem("arc-local-uid");
  if(!uid){ uid="u"+Math.random().toString(36).slice(2,10); sessionStorage.setItem("arc-local-uid",uid); }
  const load=()=>{ try{ return JSON.parse(localStorage.getItem(KEY))||{}; }catch(e){ return {}; } };
  const save=t=>{ try{ localStorage.setItem(KEY,JSON.stringify(t)); }catch(e){} };
  const parts=p=>p.split("/").filter(Boolean);
  const getAt=(t,p)=>{ let n=t; for(const k of parts(p)){ if(n==null||typeof n!=="object") return null; n=n[k]; } return n===undefined?null:n; };
  const prune=(t,ks)=>{ for(let i=ks.length-1;i>0;i--){ const par=getAt(t,ks.slice(0,i).join("/")); if(par&&typeof par==="object"&&!Object.keys(par[ks[i]]||{}).length&&typeof par[ks[i]]==="object") delete par[ks[i]]; } };
  /* behave like Firebase: empty objects and arrays are not stored */
  const fbClean=v=>{ if(Array.isArray(v)){ const a=v.map(fbClean); return a.length?a:null; }
    if(v&&typeof v==="object"){ const o={}; for(const k in v){ const c=fbClean(v[k]); if(c!=null) o[k]=c; } return Object.keys(o).length?o:null; } return v===undefined?null:v; };
  const setAt=(t,p,v)=>{ v=fbClean(v); const ks=parts(p); let n=t; for(let i=0;i<ks.length-1;i++){ if(n[ks[i]]==null||typeof n[ks[i]]!=="object") n[ks[i]]={}; n=n[ks[i]]; } const last=ks[ks.length-1]; if(v==null){ delete n[last]; prune(t,ks); } else n[last]=clone(v); };
  const L=[];
  const notify=()=>{ const t=load(); for(const l of L.slice()){
    if(l.child){ const v=getAt(t,l.p)||{}; for(const k of Object.keys(v).sort()){ if(!l.seen.has(k)){ l.seen.add(k); l.cb(k,clone(v[k])); } } }
    else { const v=getAt(t,l.p), s=JSON.stringify(v); if(s!==l.last){ l.last=s; l.cb(clone(v)); } } } };
  let pend=false; const soon=()=>{ if(pend) return; pend=true; setTimeout(()=>{ pend=false; notify(); },0); };
  const write=fn=>{ const t=load(); const r=fn(t); save(t); bc&&bc.postMessage(1); soon(); return r; };
  if(bc) bc.onmessage=soon;
  window.addEventListener("storage",e=>{ if(e.key===KEY) soon(); });
  const disc=[];
  window.addEventListener("pagehide",()=>{ if(disc.length) write(t=>disc.forEach(([p,v,u])=>{ if(u) Object.keys(v).forEach(k=>setAt(t,p+"/"+k,v[k]==="__TS__"?Date.now():v[k])); else setAt(t,p,v); })); });
  let signed=sessionStorage.getItem("arc-local-signed")==="1";
  const unsub=l=>()=>{ const i=L.indexOf(l); if(i>=0) L.splice(i,1); };
  return {
    kind:"local",
    uid:()=>uid,
    auth:{ready:Promise.resolve(),signedIn:()=>signed,user:()=>({uid,isAnonymous:true}),canGoogle:false,
      guest:async()=>{ signed=true; sessionStorage.setItem("arc-local-signed","1"); },
      google:null, signOut:async()=>{ signed=false; sessionStorage.removeItem("arc-local-signed"); }},
    now:()=>Date.now(),
    get:async p=>clone(getAt(load(),p)),
    set:async(p,v)=>write(t=>setAt(t,p,v)),
    update:async(p,o)=>write(t=>{ for(const k in o) setAt(t,p+"/"+k,o[k]); }),
    remove:async p=>write(t=>setAt(t,p,null)),
    push:(p,v)=>{ const k=pushKey(); write(t=>setAt(t,p+"/"+k,v)); return k; },
    on:(p,cb)=>{ const l={p,cb}; L.push(l); soon(); return unsub(l); },
    onChild:(p,cb)=>{ const l={p,cb,child:true,seen:new Set()}; L.push(l); soon(); return unsub(l); },
    presenceAt:(p,on,off)=>{ write(t=>Object.keys(on).forEach(k=>setAt(t,p+"/"+k,on[k]==="__TS__"?Date.now():on[k]))); const d=[p,off,1]; disc.push(d); return ()=>{ const i=disc.indexOf(d); if(i>=0) disc.splice(i,1); }; },
    presence:(p)=>{ write(t=>setAt(t,p,true)); disc.push([p,false]); return ()=>{ const i=disc.findIndex(d=>d[0]===p); if(i>=0) disc.splice(i,1); }; },
    top:async(p)=>clone(getAt(load(),p)),
    tx:async(p,fn)=>write(t=>{ const cur=clone(getAt(t,p)); const nv=fn(cur); if(nv===undefined) return {committed:false,val:cur}; setAt(t,p,nv); return {committed:true,val:nv}; }),
  };
}

let NET=null, netReady=null;
function getNet(){
  if(netReady) return netReady;
  netReady=(async()=>{
    if(WANT_FIREBASE){
      try{
        if(!window.firebase){ await loadScript(SDK+"firebase-app-compat.js"); await loadScript(SDK+"firebase-auth-compat.js"); await loadScript(SDK+"firebase-database-compat.js"); }
        NET=FirebaseNet();
      }catch(e){ console.warn(e); NET=LocalNet(); NET.failed=String(e.message||e); }
    } else NET=LocalNet();
    await NET.auth.ready;
    return NET;
  })();
  return netReady;
}

/* ================= Fun: sounds, confetti, floating reactions ================= */
const SFX={ctx:null,muted:ls.get("arc-muted",false),
  play(type){ haptic(type); try{ window.FX&&FX.on(type); }catch(e){} if(type==="turn") flashTitle("🔔 Your turn!"); if(this.muted) return; try{
    this.ctx=this.ctx||new (window.AudioContext||window.webkitAudioContext)(); const c=this.ctx; if(c.state==="suspended") c.resume();
    const N={ok:[[660,.07],[990,.12]],bad:[[196,.18]],tick:[[1200,.035]],win:[[523,.11],[659,.11],[784,.11],[1047,.3]],msg:[[880,.05],[1175,.07]],turn:[[587,.09],[880,.14]],go:[[440,.12],[880,.2]],draw:[[330,.08]]}[type]||[];
    let t=c.currentTime;
    for(const [f,d] of N){ const o=c.createOscillator(), g=c.createGain(); o.type="triangle"; o.frequency.value=f;
      g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(.16,t+.012); g.gain.exponentialRampToValueAtTime(.0001,t+d);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t+d+.03); t+=d*.85; }
  }catch(e){} },
  toggle(){ this.muted=!this.muted; ls.set("arc-muted",this.muted); }
};
const reduceMotion=()=>window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;
function confetti(){
  if(reduceMotion()) return; if(window.FX) return FX.confetti();
  const cv=document.createElement("canvas"); cv.className="ol-confetti"; document.body.appendChild(cv);
  const W=cv.width=innerWidth, H=cv.height=innerHeight, x=cv.getContext("2d");
  const cols=["#d2402a","#2463c7","#16884a","#c08400","#14603c","#ffffff"];
  const ps=Array.from({length:140},()=>({x:W/2+(Math.random()-.5)*W*.3,y:H*.35,vx:(Math.random()-.5)*14,vy:-Math.random()*14-4,r:Math.random()*6+3,c:cols[Math.floor(Math.random()*cols.length)],a:Math.random()*6}));
  let f=0; (function step(){ x.clearRect(0,0,W,H); for(const p of ps){ p.x+=p.vx; p.y+=p.vy; p.vy+=.45; p.vx*=.99; p.a+=.2; x.save(); x.translate(p.x,p.y); x.rotate(p.a); x.fillStyle=p.c; x.fillRect(-p.r/2,-p.r/2,p.r,p.r*.6); x.restore(); }
    if(++f<150) requestAnimationFrame(step); else cv.remove(); })();
}
function floatEmoji(e){
  const s=document.createElement("span"); s.className="ol-float"; s.textContent=e;
  s.style.left=(10+Math.random()*80)+"%"; document.body.appendChild(s); setTimeout(()=>s.remove(),2600);
}
const vibrate=ms=>{ try{ navigator.vibrate&&navigator.vibrate(ms); }catch(e){} };

/* ================= Room state ================= */
const AVATARS=["⚽","🦁","🐐","🔥","👑","🧤","🎯","⚡","🦅","🐺","🐉","🌟","🍀","🥷","🤖","🦊","🐯","🚀"];
const QUICK=["Nice one! 👏","Too easy 😎","No way 😱","GG 🤝","Hurry up ⏱","One more? 🔁","Haha 😂","Unlucky 😅"];
const REACTIONS=["⚽","🔥","😂","👏","😱","🐐","💀","🙌"];
const S={net:null,uid:null,profile:ls.get("arc-profile",{name:"",av:"⚽"}),code:null,meta:null,players:{},game:null,progress:{},answers:{},hand:[],
  subs:[],chat:[],unread:0,chatOpen:false,host:false,hostWait:null,joinedAt:0,view:null,lastGameKey:null,pending:false};
const me=()=>S.players[S.uid]||{name:S.profile.name,av:S.profile.av};
const R=p=>`rooms/${S.code}/${p}`;
const now=()=>S.net?S.net.now():Date.now();
const onlineUids=()=>Object.entries(S.players).filter(([u,p])=>p&&p.online).sort((a,b)=>(a[1].joined||0)-(b[1].joined||0)).map(([u])=>u);
const pname=u=>{ if(!u) return "Kick-off"; const p=S.players[u]; if(p) return p.name; const g=S.game; if(g&&g.seats){ const s=g.seats.find(x=>x.id===u); if(s) return s.name; } return "Someone"; };
const pav=u=>{ const p=S.players[u]; if(p) return p.av; const g=S.game; if(g&&g.seats){ const s=g.seats.find(x=>x.id===u); if(s) return s.av; } return "⚽"; };

/* ================= Themes (filter which players count) ================= */
const ARAB=new Set(["Tunisia","Morocco","Algeria","Egypt","Libya","Saudi Arabia","Qatar","United Arab Emirates","Iraq","Jordan","Lebanon","Syria","Palestine","Oman","Bahrain","Kuwait","Mauritania","Sudan","Comoros"].map(n=>countryIdx(n)).filter(i=>i>=0));
const inLeague=n=>{ const k=countryIdx(n); return p=>p.leagues.has(k); };
const THEMES={
  all:{l:"All football",t:null},
  eng:{l:"Premier League",t:inLeague("England")},
  esp:{l:"LaLiga",t:inLeague("Spain")},
  ita:{l:"Serie A",t:inLeague("Italy")},
  ger:{l:"Bundesliga",t:inLeague("Germany")},
  fra:{l:"Ligue 1",t:inLeague("France")},
  ksa:{l:"Saudi Pro League",t:inLeague("Saudi Arabia")},
  arab:{l:"Arab footballers",t:p=>ARAB.has(p.k)},
  africa:{l:"African players",t:p=>COUNTRIES[p.k].conf==="CAF"},
  sam:{l:"South Americans",t:p=>COUNTRIES[p.k].conf==="CONMEBOL"},
  legends:{l:"Legends (born before 1985)",t:p=>p.born<1985},
  young:{l:"New generation (born 2000+)",t:p=>p.born>=2000},
};
const THEME_OPTS=Object.entries(THEMES).map(([k,v])=>[k,v.l]);
const themeOf=x=>THEMES[(x&&x.theme)||"all"]||THEMES.all;
const fitsTheme=(th,id)=>!th.t||th.t(PLAYERS[id]);
const themeTag=g=>{ const th=themeOf(g); return th.t?` · ${th.l}`:""; };

/* ================= Games: settings ================= */
const GAMES={
  close:{name:"Guess the Player",icon:"#1",blurb:"Race: unlimited guesses, first to find the secret player wins. Team: take turns on one shared list.",
    set:{mode:[["race","Race"],["coop","Team (take turns)"]],level:[["0","Stars"],["1","Well known"],["2","Deep cuts"]],era:[["all","Any era"],["modern","Born 1990+"],["classic","Before 1990"]],secs:[[20,"20s"],[30,"30s"],[45,"45s"],[60,"60s"]],theme:THEME_OPTS},def:{mode:"race",level:"0",era:"all",secs:30,theme:"all"}},
  thirty:{name:"30 Seconds",icon:"30",blurb:"Same category on every phone. Answers nobody else gave score double.",
    set:{rounds:[[3,"3 rounds"],[5,"5 rounds"],[8,"8 rounds"]],secs:[[20,"20s"],[30,"30s"],[45,"45s"]],scoring:[["unique","Unique ×2"],["count","1 point each"]],theme:THEME_OPTS},def:{rounds:5,secs:30,scoring:"unique",theme:"all"}},
  letters:{name:"Letter Rush",icon:"K",blurb:"One letter, everyone at once. Unique answers score double.",
    set:{rounds:[[3,"3 rounds"],[5,"5 rounds"]],secs:[[30,"30s"],[60,"60s"],[90,"90s"]],scoring:[["unique","Unique ×2"],["count","1 point each"]],theme:THEME_OPTS},def:{rounds:3,secs:60,scoring:"unique",theme:"all"}},
  chain:{name:"Name Chain",icon:"O→O",blurb:"Take turns. Each name starts with the last letter of the one before.",
    set:{secs:[[10,"10s"],[15,"15s"],[20,"20s"],[30,"30s"]],theme:THEME_OPTS},def:{secs:20,theme:"all"}},
  career:{name:"Career Path",icon:"⇢",blurb:"A career appears club by club, oldest first. Name the player early for more points.",
    set:{rounds:[[3,"3 rounds"],[5,"5 rounds"],[8,"8 rounds"]],secs:[[5,"Club every 5s"],[7,"Every 7s"],[10,"Every 10s"]],level:[["0","Stars"],["1","Well known"]],theme:THEME_OPTS},def:{rounds:5,secs:7,level:"0",theme:"all"}},
  worldcup:{name:"World Cup Run",icon:"🏆",blurb:"Seven matches from the group stage to the final. Name players of the opposing nation to score goals.",
    set:{secs:[[30,"30s matches"],[45,"45s"],[60,"60s"]]},def:{secs:45}},
  whoami:{name:"Who Am I?",icon:"?",blurb:"Clues appear one by one for everyone. Name the mystery player early for more points.",
    set:{rounds:[[3,"3 rounds"],[5,"5 rounds"],[8,"8 rounds"]],secs:[[5,"Clue every 5s"],[7,"Every 7s"],[10,"Every 10s"]],level:[["0","Stars"],["1","Well known"]],theme:THEME_OPTS},def:{rounds:5,secs:7,level:"0",theme:"all"}},
  combo:{name:"Team Combo",icon:"＋",blurb:"Each player picks a club. Then name one player who played for all of them, or at least one.",
    set:{size:[["all","1 club per player"],[1,"1 club"],[2,"2 clubs"],[3,"3 clubs"],[4,"4 clubs"]],rounds:[[3,"3 rounds"],[5,"5 rounds"],[8,"8 rounds"]],secs:[[30,"30s to answer"],[45,"45s"],[60,"60s"]]},def:{size:"all",rounds:5,secs:45}},
  xi:{name:"Starting XI",icon:"XI",blurb:"A famous line-up appears as 11 shirts on a pitch. Fill it together: first to name a player gets the point.",
    set:{rounds:[[1,"1 match"],[3,"3 matches"],[5,"5 matches"]],secs:[[90,"90s"],[150,"2½ min"],[240,"4 min"]],pool:[["top","Biggest nights"],["all","All matches"]]},def:{rounds:3,secs:150,pool:"top"}},
  deepcut:{name:"Deep Cut",icon:"💎",blurb:"Same prompt for everyone: name a player who fits. The rarer your pick, the more it scores. Say one nobody else did for a bonus. Two wrong names and the keeper saves it.",
    set:{level:[["classic","Classic"],["niche","Niche"]],rounds:[[5,"5 prompts"],[7,"7 prompts"],[10,"10 prompts"]],secs:[[20,"20s"],[25,"25s"],[40,"40s"]]},def:{level:"classic",rounds:7,secs:25}},
  degrees:{name:"Six Degrees",icon:"🔗",blurb:"Link two players through teammates. Shortest chain first wins.",
    set:{level:[["stars","⭐ Stars only"],["known","Well known"],["any","Any player"]],links:[[2,"Easy · 2 links"],[3,"Medium · 3"],[4,"Hard · 4"]],rounds:[[3,"3 rounds"],[5,"5 rounds"]],secs:[[90,"90s"],[150,"2½ min"],[240,"4 min"]]},def:{level:"stars",links:3,rounds:3,secs:150}},
  linkup:{name:"Link Up",icon:"▮▮▮",blurb:"The football card game. Private hands, CPUs can fill seats.",
    set:{hand:[[5,"5 cards"],[7,"7 cards"],[9,"9 cards"]],secs:[[30,"30s turns"],[45,"45s turns"],[0,"No timer"]],cpus:[[0,"No CPU"],[1,"+1 CPU"],[2,"+2 CPU"]],level:[["easy","Easy CPU"],["normal","Normal CPU"],["hard","Hard CPU"]]},def:{hand:7,secs:45,cpus:0,level:"normal"}},
};

/* ================= Shell & profile ================= */
function shell(){
  const root=q("v-online"); if(root.dataset.ready) return; root.dataset.ready="1";
  root.innerHTML=`<div class="backbar"><button class="btn ghost" data-go="">← All games</button>
      <span class="ol-tools"><span class="ol-mode" id="ol-mode"></span><button class="btn ghost" id="ol-mute" aria-label="Sound on or off"></button></span></div>
    <div id="ol-main"></div>`;
  const mute=q("ol-mute"); paintMute(); mute.onclick=()=>{ SFX.toggle(); paintMute(); SFX.play("ok"); };
}
function modeBadge(){
  const m=q("ol-mode"); if(!m) return;
  m.textContent=S.net.kind==="firebase"?"Online":"Demo: this device only";
  m.className="ol-mode"+(S.net.kind==="firebase"?" live":"");
}
function profileForm(onDone){
  const p=S.profile;
  return `<div class="field"><span>Your name</span><input id="ol-name" maxlength="16" value="${E(p.name)}" placeholder="e.g. Aziz" autocomplete="nickname"></div>
    <div class="field"><span>Pick an avatar</span><div class="ol-avs" id="ol-avs">${AVATARS.map(a=>`<button type="button" aria-pressed="${a===p.av}" data-av="${a}">${a}</button>`).join("")}</div></div>`;
}
function bindProfile(){
  q("ol-avs").querySelectorAll("button").forEach(b=>b.onclick=()=>{ q("ol-avs").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true"); S.profile.av=b.dataset.av; });
}
function saveProfile(){
  const n=(q("ol-name").value||"").trim().slice(0,16);
  if(!n){ q("ol-name").focus(); toast("Type a name first."); return false; }
  S.profile.name=n; ls.set("arc-profile",S.profile); return true;
}
function toast(t){ const el=document.createElement("div"); el.className="ol-toast"; el.textContent=t; document.body.appendChild(el); setTimeout(()=>el.remove(),2600); }

function renderSignIn(){
  const main=q("ol-main"); S.view="signin";
  const local=S.net.kind==="local";
  main.innerHTML=`<h2 class="view-title">Play online</h2>
    <p class="lede">Create a room, send the code to your friends, and play together from any phone or computer. Chat and reactions included.</p>
    ${local?`<div class="ol-note">${S.net.failed?"Couldn't reach the online service, so this is":"Online play isn't switched on for this copy yet. This is"} <b>demo mode</b>: rooms work between tabs of this browser only. The site owner turns on real online play by adding a Firebase config (see the README).</div>`:""}
    <div class="panel">${profileForm()}
      <div class="actions"><button class="btn primary" id="ol-guest">Play as guest</button>${S.net.auth.canGoogle?`<button class="btn" id="ol-google">Sign in with Google</button>`:""}</div>
      <p class="note" style="margin:0">Guests just need a name. Google sign-in keeps the same player on every device.</p></div>`;
  bindProfile();
  q("ol-guest").onclick=async()=>{ if(!saveProfile()) return; try{ await S.net.auth.guest(); afterSignIn(); }catch(e){ toast(authError(e)); } };
  if(q("ol-google")) q("ol-google").onclick=async()=>{ const n=(q("ol-name").value||"").trim(); try{ await S.net.auth.google(); const u=S.net.auth.user(); if(!n&&u&&u.displayName){ q("ol-name").value=u.displayName.split(" ")[0]; } if(!saveProfile()) return; afterSignIn(); }catch(e){ toast(authError(e)); } };
}
function authError(e){
  const c=String((e&&(e.code||e.message))||e);
  if(/configuration-not-found|CONFIGURATION_NOT_FOUND/.test(c)) return "Online sign-in isn't switched on yet: the site owner needs to open Firebase → Authentication → Get started.";
  if(/operation-not-allowed|admin-restricted/.test(c)) return "This sign-in method is turned off. The site owner needs to enable it in Firebase → Authentication → Sign-in method.";
  if(/unauthorized-domain/.test(c)) return "This website isn't on Firebase's list of allowed domains yet (Authentication → Settings → Authorized domains).";
  if(/popup-closed|cancelled-popup/.test(c)) return "Sign-in window was closed.";
  if(/network/.test(c)) return "No connection. Check your internet and try again.";
  return "Couldn't sign in: "+(e.message||c);
}
function afterSignIn(){ S.uid=S.net.uid(); socialStart(); const pend=ls.get("arc-daily-pending",null); if(pend) postDaily(pend);
  const h=location.hash.replace("#",""); const m=h.match(/^join-([A-Z]{5})$/); if(m) enterRoom(m[1]); else if(h==="leaders") renderLeaders(); else if(h==="friends") renderFriends(); else if(h==="profile") renderProfile(S.uid); else if(/^u-/.test(h)) renderProfile(h.slice(2)); else renderHome(); }

/* compact game picker: icon tiles plus a line describing the chosen game */
function gameTiles(id,sel,enabled){
  return `<div class="ol-games ol-tiles" id="${id}">${Object.entries(GAMES).map(([k,x])=>`<button type="button" class="ol-game" data-g="${k}" aria-pressed="${k===sel}" ${enabled?"":"disabled"}><span class="glyph">${x.icon}</span><span><b>${x.name}</b><small>${x.blurb}</small></span></button>`).join("")}</div>
    <p class="ol-chosen" id="${id}-about"><b>${E(GAMES[sel].name)}</b> · ${E(GAMES[sel].blurb)}</p>`;
}
function paintChosen(id,k){ const a=q(id+"-about"); if(a) a.innerHTML=`<b>${E(GAMES[k].name)}</b> · ${E(GAMES[k].blurb)}`; }
function renderHome(){
  const main=q("ol-main"); S.view="home";
  const u=S.net.auth.user();
  main.innerHTML=`${rejoinHTML()}<div class="ol-me"><span class="ol-av big">${E(S.profile.av)}</span><div><b>${E(S.profile.name)}</b><div class="note">${u&&!u.isAnonymous?"Signed in with Google":"Playing as a guest"}</div></div>
      <button class="btn ghost" id="ol-edit">Edit</button><button class="btn ghost" id="ol-out">Sign out</button></div>
    <div class="ol-quick"><a class="ol-q" href="#profile" data-go="profile"><span>👤</span>Profile</a><a class="ol-q" href="#challenges" data-go="challenges"><span>🎯</span>Challenges</a><a class="ol-q" href="#leaders" data-go="leaders"><span>🏆</span>Leaderboards</a><a class="ol-q" href="#friends" data-go="friends"><span>👥</span>Friends</a></div>
    <div class="ol-two">
      <div class="panel"><h3 class="ol-h">Create a room</h3><p class="note" style="margin:0">Pick the first game. You can switch games in the room.</p>
        ${gameTiles("ol-pick","close",true)}
        <div class="field"><span>Who can join</span><div class="seg" id="ol-vis"><button type="button" data-v="private" aria-pressed="true">🔒 Private · code only</button><button type="button" data-v="public" aria-pressed="false">🌍 Public · anyone can find it</button></div></div>
        <div class="field"><span>Max players</span><div class="seg" id="ol-max">${MAX_OPTS.map(v=>`<button type="button" data-v="${v}" aria-pressed="${v===8}">${v}</button>`).join("")}</div></div>
        <div class="field" id="ol-titlef" hidden><span>Room name in the public list</span><input id="ol-title" class="ol-text" maxlength="28" placeholder="${E(S.profile.name)}'s room"></div>
        <button class="btn primary go" id="ol-create">Create room</button></div>
      <div class="panel"><h3 class="ol-h">Join a room</h3><p class="note" style="margin:0">Type the 5-letter code your friend sent you.</p>
        <form id="ol-joinf" class="answer"><input id="ol-code" maxlength="5" autocomplete="off" autocapitalize="characters" placeholder="ABCDE" aria-label="Room code" style="text-transform:uppercase;letter-spacing:.3em;font-weight:700"><button class="btn primary">Join</button></form>
        ${S.net.kind==="local"?`<p class="note" style="margin:0">Demo mode: open this page in another tab to join your own room.</p>`:""}
        <h3 class="ol-h" style="margin-top:8px">🌍 Public rooms</h3>
        <div class="ol-board" id="ol-pub"><p class="note" style="margin:0">Looking for rooms…</p></div>
        <button class="btn" id="ol-quick">⚡ Quick join</button></div>
    </div>`;
  let pick="close";
  q("ol-pick").querySelectorAll("button").forEach(b=>b.onclick=()=>{ q("ol-pick").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true"); pick=b.dataset.g; paintChosen("ol-pick",pick); });
  let vis="private", max=8;
  q("ol-vis").querySelectorAll("button").forEach(b=>b.onclick=()=>{ q("ol-vis").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true"); vis=b.dataset.v; q("ol-titlef").hidden=vis!=="public"; });
  q("ol-max").querySelectorAll("button").forEach(b=>b.onclick=()=>{ q("ol-max").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true"); max=+b.dataset.v; });
  q("ol-create").onclick=()=>createRoom(pick,{vis,max,title:(q("ol-title").value||"").trim().slice(0,28)}); bindRejoin(main);
  q("ol-quick").onclick=quickJoin; startPub(); paintSocial();
  q("ol-joinf").onsubmit=e=>{ e.preventDefault(); const c=(q("ol-code").value||"").toUpperCase().replace(/[^A-Z]/g,""); if(c.length!==5){ toast("Room codes have 5 letters."); return; } enterRoom(c); };
  q("ol-out").onclick=async()=>{ stopPub(); socialStop(); await S.net.auth.signOut(); renderSignIn(); };
  q("ol-edit").onclick=()=>{ const m=q("ol-main"); m.innerHTML=`<div class="panel">${profileForm()}<div class="actions"><button class="btn primary" id="ol-save">Save</button></div></div>`; bindProfile(); q("ol-save").onclick=()=>{ if(saveProfile()){ if(SO.on) S.net.update(`users/${S.uid}`,{n:S.profile.name,a:S.profile.av}); renderHome(); } }; };
}

/* ================= Rooms ================= */
const CODE_ABC="ABCDEFGHJKLMNPQRSTUVWXYZ";
const genCode=()=>Array.from({length:5},()=>CODE_ABC[Math.floor(Math.random()*CODE_ABC.length)]).join("");
async function createRoom(game,opts){
  opts=opts||{};
  for(let i=0;i<8;i++){
    const code=genCode();
    const meta={host:S.uid,game,settings:clone(GAMES[game].def),status:"lobby",created:now(),v:1,vis:opts.vis==="public"?"public":"private",max:+opts.max||8};
    if(opts.title) meta.title=opts.title;
    const r=await S.net.tx(`rooms/${code}/meta`,cur=>cur?undefined:meta);
    if(r.committed){ await enterRoom(code,true); return; }
  }
  toast("Couldn't create a room. Try again.");
}
async function enterRoom(code,fresh){
  if(S.code===code&&S.view==="room"){ renderRoom(); return; }
  if(S.code&&S.code!==code) await leaveRoom(true);
  const meta=await S.net.get(`rooms/${code}/meta`);
  if(!meta){ const lr=lastRoom(); if(lr&&lr.code===code) ls.set("arc-last-room",null); toast(`Room ${code} doesn't exist (or has closed).`); if(location.hash!=="#online") location.hash="online"; else renderHome(); return; }
  if(await S.net.get(`rooms/${code}/kicked/${S.uid}`)){ toast(`The host removed you from room ${code}.`); if(location.hash!=="#online") location.hash="online"; else renderHome(); return; }
  const already=await S.net.get(`rooms/${code}/players/${S.uid}`);
  if(!already&&meta.max){ const ps=await S.net.get(`rooms/${code}/players`)||{}; const n=Object.values(ps).filter(p=>p&&p.online).length;
    if(n>=meta.max){ toast(`Room ${code} is full (${n}/${meta.max}).`); if(location.hash!=="#online") location.hash="online"; else renderHome(); return; } }
  stopPub();
  S.code=code; S.meta=meta; S.players={}; S.game=null; S.progress={}; S.answers={}; S.chat=[]; S.hand=[]; S.unread=0;
  const prev=await S.net.get(R(`players/${S.uid}`));
  S.joinedAt=(prev&&prev.joined)||now();
  await S.net.set(R(`players/${S.uid}`),{name:S.profile.name,av:S.profile.av,joined:S.joinedAt,online:true,pts:(prev&&prev.pts)||0,wins:(prev&&prev.wins)||0});
  S.subs.push(S.net.presenceAt(R(`players/${S.uid}`),{online:true},{online:false,seen:"__TS__"}));
  if(!prev) sys(`${S.profile.av} ${S.profile.name} joined the room`);
  if(location.hash!=="#join-"+code) history.replaceState(null,"","#join-"+code);
  ls.set("arc-last-room",{code,at:Date.now()}); S.seen=null; S.typing={}; setMyRoom(code);
  S.view="room"; renderRoom();
  S.subs.push(S.net.on(R("meta"),v=>{ if(!v){ roomClosed(); return; } S.meta=v; checkHost(); syncLobby(); paintRoster(); refresh(); }));
  S.subs.push(S.net.on(R("players"),v=>{ S.players=v||{};
    if(!S.players[S.uid]&&S.view==="room"&&S.code){ const c=S.code; teardown(); ls.set("arc-last-room",null); toast(`You were removed from room ${c}.`); location.hash="online"; return; }
    checkHost(); paintRoster(); trackSeason(); syncLobby(); refresh(); }));
  S.subs.push(S.net.on(R("typing"),v=>{ S.typing=v||{}; paintTyping(); }));
  S.subs.push(S.net.on(R("game"),v=>{ const old=S.game; S.game=v; onGameChange(old,v); refresh(); }));
  S.subs.push(S.net.on(R("progress"),v=>{ S.progress=v||{}; refresh(); }));
  S.subs.push(S.net.on(R("answers"),v=>{ S.answers=v||{}; refresh(); }));
  S.subs.push(S.net.on(`hands/${S.code}/${S.uid}`,v=>{ S.hand=arr(v); refresh(); }));
  S.subs.push(S.net.onChild(R("chat"),(k,m)=>addChat(k,m)));
}
function roomClosed(){ toast("This room has closed."); teardown(); location.hash="online"; }
function teardown(){ setMyRoom(null); document.body.style.overflow=""; const pk=q("ol-peek"); if(pk) pk.remove(); S.subs.forEach(f=>{ try{f();}catch(e){} }); S.subs=[]; Host.stop(); S.code=null; S.meta=null; S.game=null; S.view=null; clearTimeout(S.hostWait); S.hostWait=null; S.host=false; }
async function leaveRoom(silent){
  if(!S.code) return;
  const code=S.code, uid=S.uid, wasHost=S.meta&&S.meta.host===uid;
  const others=onlineUids().filter(u=>u!==uid);
  if(!silent){ sys(`${S.profile.name} left`); ls.set("arc-last-room",null); }
  typingStop();
  teardown();
  await S.net.remove(`rooms/${code}/players/${uid}`);
  if(wasHost){
    if(others.length) await S.net.set(`rooms/${code}/meta/host`,others[0]);
    else { await S.net.remove(`lobby/${code}`).catch(()=>{}); await S.net.remove(`secrets/${code}`); await S.net.remove(`hands/${code}`); await S.net.remove(`rooms/${code}`); }
  }
}
function checkHost(){
  const m=S.meta; if(!m) return;
  const hp=S.players[m.host], alive=hp&&hp.online;
  if(alive){ clearTimeout(S.hostWait); S.hostWait=null; }
  else if(!S.hostWait){
    S.hostWait=setTimeout(async()=>{ S.hostWait=null; if(!S.meta) return;
      const old=S.meta.host, hp2=S.players[old]; if(hp2&&hp2.online) return;
      const c=onlineUids(); if(!c.length||c[0]!==S.uid) return;
      const r=await S.net.tx(R("meta/host"),cur=>(cur==null||cur===old)?S.uid:undefined);
      if(r.committed) sys(`${S.profile.name} is now the host`);
    },4000);
  }
  const am=m.host===S.uid;
  if(am!==S.host){ S.host=am; am?Host.start():Host.stop(); refresh(); }
}

/* ================= Chat ================= */
function sendChat(t,k){ if(!S.code) return; S.net.push(R("chat"),{u:S.uid,n:S.profile.name,a:S.profile.av,t:String(t).slice(0,200),k:k||"m",ts:now()}); }
function sys(t){ if(!S.code) return; S.net.push(R("chat"),{u:"",n:"",a:"",t:String(t).slice(0,200),k:"s",ts:now()}); }
function addChat(k,m){
  if(!m) return; S.chat.push(m); if(S.chat.length>120) S.chat.shift();
  const fresh=now()-(m.ts||0)<6000;
  if(m.k==="r"){ if(fresh) floatEmoji(m.t); }
  else if(m.k==="c"){ if(fresh){ floatEmoji(m.t); if(m.to===S.uid){ toast(`📣 ${m.n} is cheering for you ${m.t}`); haptic("ok"); } } }
  else if(fresh&&m.u!==S.uid&&m.k==="m"){ SFX.play("msg"); flashTitle(`💬 ${m.n}: ${m.t}`.slice(0,40)); if(!S.chatOpen&&!wideChat()){ S.unread++; peek(m); } }
  paintChat();
}
function peek(m){
  const old=q("ol-peek"); if(old) old.remove();
  const b=document.createElement("button"); b.type="button"; b.className="ol-peek"; b.id="ol-peek";
  b.innerHTML=`<b>${E(m.a)} ${E(m.n)}</b><span>${E(m.t)}</span>`;
  b.onclick=()=>{ b.remove(); openChat(); };
  document.body.appendChild(b); clearTimeout(peek.t); peek.t=setTimeout(()=>b.remove(),4000);
}
function openChat(){
  const box=q("ol-chatbox"); if(!box) return;
  S.chatOpen=true; S.unread=0; box.classList.add("open"); const pk=q("ol-peek"); if(pk) pk.remove();
  if(!wideChat()){ q("ol-backdrop").hidden=false; document.body.style.overflow="hidden"; }
  fitChat(); paintChat(); const l=q("ol-msgs"); l.scrollTop=l.scrollHeight;
}
function closeChat(){
  const box=q("ol-chatbox"); S.chatOpen=false; if(box) box.classList.remove("open");
  if(q("ol-backdrop")) q("ol-backdrop").hidden=true; document.body.style.overflow="";
  if(document.activeElement&&document.activeElement.id==="ol-chatin") document.activeElement.blur();
  fitChat();
}
/* keep the chat sheet above the phone keyboard */
function fitChat(){
  const box=q("ol-chatbox"), vv=window.visualViewport; if(!box||!vv) return;
  // Only follow the keyboard while the chat is open. When scrolling, the address bar
  // changes the viewport too, and lifting the closed sheet made it slide into view.
  let kb=Math.max(0,window.innerHeight-vv.height-vv.offsetTop); if(!S.chatOpen||kb<120) kb=0;
  box.style.setProperty("--kb",kb+"px"); box.style.setProperty("--vvh",Math.max(240,vv.height-24)+"px");
  if(S.chatOpen){ const l=q("ol-msgs"); if(l) l.scrollTop=l.scrollHeight; }
}
window.addEventListener("hashchange",()=>{ if(S.chatOpen) closeChat(); });
document.addEventListener("keydown",e=>{ if(e.key==="Escape"&&S.chatOpen) closeChat(); });
if(window.visualViewport){ visualViewport.addEventListener("resize",fitChat); visualViewport.addEventListener("scroll",fitChat); }
const wideChat=()=>window.matchMedia&&matchMedia("(min-width: 960px)").matches;
function paintChat(){
  const list=q("ol-msgs"); if(!list) return;
  const atBottom=list.scrollHeight-list.scrollTop-list.clientHeight<80;
  let prev=null;
  const hm=ts=>{ const d=new Date(ts||0); return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); };
  list.innerHTML=S.chat.map(m=>{
    let h;
    if(m.k==="s") h=`<div class="msg-s">${E(m.t)}</div>`;
    else if(m.k==="r") h=`<div class="msg-r"><span>${E(m.a)} ${E(m.n)}</span> ${E(m.t)}</div>`;
    else if(m.k==="c") h=`<div class="msg-r"><span>${E(m.a)} ${E(m.n)}</span> cheers for ${E(pname(m.to))} ${E(m.t)}</div>`;
    else { const cont=prev&&prev.k==="m"&&prev.u===m.u&&(m.ts-prev.ts)<120000;
      h=`<div class="msg${m.u===S.uid?" mine":""}${cont?" cont":""}">${cont?"":`<span class="msg-who">${m.u===S.uid?"You":E(m.a)+" "+E(m.n)}<span class="msg-time">${hm(m.ts)}</span></span>`}<span class="msg-t">${E(m.t)}</span></div>`; }
    prev=m; return h;
  }).join("")||`<div class="msg-s">Say hi 👋</div>`;
  if(atBottom||S.chat.length<3) list.scrollTop=list.scrollHeight;
  ["ol-chatbadge","ol-barbadge"].forEach(id=>{ const b=q(id); if(b){ b.textContent=S.unread>9?"9+":(S.unread||""); b.hidden=!S.unread; } });
}

/* ================= Room screen ================= */
function renderRoom(){ stopPub();
  const main=q("ol-main"); if(!main) return;
  main.innerHTML=`<div class="ol-room">
    <div class="ol-col">
      <div class="ol-roombar">
        <div class="ol-code"><span class="note">Room · <span id="ol-vistag"></span></span><b id="ol-roomcode">${S.code}</b></div>
        <button class="btn primary" id="ol-invite">📲 Invite</button>
        <button class="btn ghost" id="ol-leave">Leave</button>
      </div>
      <div class="ol-roster" id="ol-roster"></div>
      <div id="ol-stage"></div>
    </div>
    <aside class="ol-chat" id="ol-chatbox" aria-label="Room chat">
      <div class="ol-chathead"><b>Chat</b><span class="ol-typing" id="ol-typing" aria-live="polite"></span><button class="btn ghost" id="ol-chatclose">Close</button></div>
      <div class="ol-msgs" id="ol-msgs" aria-live="polite"></div>
      <div class="ol-quick" aria-label="Quick messages">${QUICK.map(t=>`<button type="button" data-q="${E(t)}">${E(t)}</button>`).join("")}</div>
      <div class="ol-reacts">${REACTIONS.map(r=>`<button type="button" data-r="${r}" aria-label="Send ${r}">${r}</button>`).join("")}</div>
      <form class="ol-chatform" id="ol-chatform"><input id="ol-chatin" maxlength="200" autocomplete="off" placeholder="Message…" aria-label="Chat message"><button class="btn primary">Send</button></form>
    </aside>
    <button class="ol-fab" id="ol-fab" aria-label="Open chat">💬<b id="ol-chatbadge" hidden></b></button>
    <div class="ol-backdrop" id="ol-backdrop" hidden></div>
  </div>`;
  q("ol-invite").onclick=openInvite;
  q("ol-leave").onclick=async()=>{ await leaveRoom(); location.hash="online"; };
  q("ol-chatform").onsubmit=e=>{ e.preventDefault(); const v=q("ol-chatin").value.trim(); if(!v) return; q("ol-chatin").value=""; sendChat(v); typingStop(); };
  q("ol-chatbox").querySelectorAll("[data-r]").forEach(b=>b.onclick=()=>sendChat(b.dataset.r,"r"));
  q("ol-chatbox").querySelectorAll("[data-q]").forEach(b=>b.onclick=()=>{ sendChat(b.dataset.q); haptic("ok"); });
  q("ol-fab").onclick=openChat;
  q("ol-chatclose").onclick=closeChat;
  q("ol-backdrop").onclick=closeChat;
  q("ol-chatin").addEventListener("focus",()=>setTimeout(fitChat,250));
  paintRoster(); paintChat(); refresh();
}
function paintRoster(){
  const el=q("ol-roster"); if(!el) return;
  const list=Object.entries(S.players).sort((a,b)=>(a[1].joined||0)-(b[1].joined||0));
  el.innerHTML=list.map(([u,p])=>`<button type="button" class="ol-chip${p.online?"":" off"}${u===S.uid?" me":""}" data-pu="${E(u)}" aria-label="${E(p.name)}: open player card"><span class="ol-av">${E(p.av)}${SO.friends[u]?`<i class="dot on" title="Friend"></i>`:""}</span>${E(p.name)}${S.meta&&S.meta.host===u?" 👑":""}${p.online?"":`<small>away · ${E(ago(p.seen))}</small>`}<b title="Points in this room">${p.pts||0}</b></button>`).join("");
  el.querySelectorAll("[data-pu]").forEach(b=>b.onclick=()=>openPlayer(b.dataset.pu));
  const vt=q("ol-vistag"); if(vt) vt.textContent=visTag();
}
let rAF=0;
function refresh(){ if(rAF) return; rAF=requestAnimationFrame(()=>{ rAF=0; renderStage(); }); }
function renderStage(){
  const st=q("ol-stage"); if(!st||S.view!=="room") return;
  if(!S.meta){ st.innerHTML=`<p class="note">Loading room…</p>`; return; }
  if(S.meta.status!=="playing"||!S.game) return renderLobby(st);
  const eng=ENG[S.game.kind]; if(eng) eng.render(st);
  paintCheer(st); paintTyping();
  if(S.game.phase==="over"&&tourOn()) st.querySelectorAll(".ol-tourbox").forEach(el=>{ const h=tourTable(); if(el.outerHTML!==h) el.outerHTML=h; });
}
function skel(st,key,html){ if(st.dataset.key!==key){ st.dataset.key=key; st.innerHTML=html; return true; } return false; }

const LBL={mode:"Mode",secs:"Time",cpus:"Computer players",level:"Difficulty",era:"Era",hand:"Cards each",rounds:"Rounds",scoring:"Scoring",theme:"Theme"};
const LBL_GAME={close:{secs:"Time per turn (team mode)",level:"Secret player from"},linkup:{level:"CPU strength"},whoami:{secs:"Clue speed",level:"Mystery player from"},career:{secs:"Club speed",level:"Mystery player from"},worldcup:{secs:"Match length"},combo:{size:"Clubs in the combo",secs:"Answer time"},xi:{rounds:"Matches",pool:"Line-ups from"},degrees:{links:"Distance",level:"Players"},deepcut:{level:"Prompts",rounds:"Prompts per game",secs:"Answer time"}};
const setLabel=(game,k)=>(LBL_GAME[game]&&LBL_GAME[game][k])||LBL[k]||k;
let lobbyFilm="";
function renderLobby(st){
  const m=S.meta, g=GAMES[m.game], host=S.host;
  const fresh=skel(st,"lobby-"+host,`<div id="ol-champ"></div><div class="panel ol-lobby">
    <div class="section-label"><span>${host?"1 · Choose the game":"Next game"}</span><span id="ol-hostlbl"></span></div>
    ${gameTiles("ol-lg",m.game,host)}
    <div class="section-label" id="ol-setlbl"><span>${host?"2 · Settings":"Settings"}</span></div>
    <div id="ol-sets"></div></div>
    ${host?`<details class="panel ol-more" id="ol-roommore"><summary><span>⚙️ Room settings</span><small id="ol-roomsum"></small></summary><div id="ol-roomset"></div></details>
    <details class="panel ol-more" id="ol-tourmore"><summary><span>🏆 Tournament mode</span><small>Several games in a row, one champion</small></summary><div id="ol-tour"></div></details>`
    :`<div id="ol-roomset"></div><div id="ol-tour"></div>`}
    <div class="ol-startbar${host?"":" guest"}" id="ol-start"></div>`);
  q("ol-hostlbl").textContent=host?"You're the host":"Host: "+pname(m.host);
  st.querySelectorAll("#ol-lg button").forEach(b=>{ b.setAttribute("aria-pressed",String(b.dataset.g===m.game)); if(fresh&&host) b.onclick=()=>S.net.update(R("meta"),{game:b.dataset.g,settings:clone(GAMES[b.dataset.g].def)}); });
  if(m.game==="deepcut"&&lobbyFilm!==S.code) PEN.warm(); lobbyFilm=m.game==="deepcut"?S.code:"";       // the 3D film loads while people are still joining
  paintChosen("ol-lg",m.game); if(q("ol-roomsum")) q("ol-roomsum").textContent=visTag();
  const sets=q("ol-sets"); const cur=m.settings||g.def;
  const setsKey=JSON.stringify([m.game,cur,host]);
  if(sets.dataset.k!==setsKey){ sets.dataset.k=setsKey;   // long option lists become a dropdown
    sets.innerHTML=Object.entries(g.set).map(([k,opts])=>opts.length>6
      ?`<div class="field"><span>${setLabel(m.game,k)}</span><select data-k="${k}" ${host?"":"disabled"} aria-label="${E(setLabel(m.game,k))}">${opts.map(([v,l])=>`<option value="${E(String(v))}" ${String(cur[k])===String(v)?"selected":""}>${l}</option>`).join("")}</select></div>`
      :`<div class="field"><span>${setLabel(m.game,k)}</span><div class="seg">${opts.map(([v,l])=>`<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${String(cur[k])===String(v)}" ${host?"":"disabled"}>${l}</button>`).join("")}</div></div>`).join("");
    if(host){ const setv=(k,v)=>{ const o=GAMES[m.game].set[k].find(x=>String(x[0])===v); if(o) S.net.set(R("meta/settings/"+k),o[0]); };
      sets.querySelectorAll("button").forEach(b=>b.onclick=()=>setv(b.dataset.k,b.dataset.v));
      sets.querySelectorAll("select").forEach(x=>x.onchange=()=>setv(x.dataset.k,x.value)); } }
  const n=onlineUids().length, need=m.game==="linkup"?Math.max(0,2-n-Number(cur.cpus||0)):0, over=m.game==="linkup"&&n+Number(cur.cpus||0)>LINKUP_MAX;
  const chatBtn=`<button type="button" class="btn ol-barchat" id="ol-barchat" aria-label="Open chat">💬<b id="ol-barbadge" ${S.unread?"":"hidden"}>${S.unread>9?"9+":(S.unread||"")}</b></button>`;
  q("ol-start").innerHTML=host
    ?`<div class="ol-barrow">${chatBtn}<button class="btn primary go" id="ol-go" ${need||over?"disabled":""}><span class="ol-goicon">▶</span>Start ${E(g.name)}</button></div><span class="note">${need?"Link Up needs 2 seats: invite a friend or add a CPU.":over?`Link Up supports up to ${LINKUP_MAX} players (the deck runs out). Remove CPUs or pick another game.`:`${n} player${n>1?"s":""} in the room`}</span>`
    :`<div class="ol-barrow">${chatBtn}<span class="ol-wait"><i></i>Waiting for ${E(pname(m.host))} to start the game…</span></div>`;
  if(q("ol-barchat")) q("ol-barchat").onclick=openChat;
  if(host&&q("ol-go")) q("ol-go").onclick=()=>startGame();
  const rs=q("ol-roomset"), rk=JSON.stringify([m.vis,m.max,m.title,m.ranked,host,n]); if(rs.dataset.k!==rk){ rs.dataset.k=rk; rs.innerHTML=roomSettingsHTML(); bindRoomSettings(); }
  const tw=q("ol-tour"), tk=JSON.stringify([S.meta.tour||null,host,Object.keys(S.players).length]);
  if(tw.dataset.k!==tk){ tw.dataset.k=tk; q("ol-champ").innerHTML=championHTML(); tw.innerHTML=tourPanel(); bindTourPanel();
    if(q("ol-tclear")) q("ol-tclear").onclick=()=>S.net.set(R("meta/tour"),null); }
}
async function startGame(){
  const m=S.meta, eng=ENG[m.game];
  const set=Object.assign({},GAMES[m.game].def,m.settings||{});
  const g=await eng.start(set);
  await S.net.update(`rooms/${S.code}`,{game:g,answers:null,progress:null,actions:null,"meta/status":"playing"});
  SFX.play("go");
}
async function toLobby(){
  await S.net.remove(`secrets/${S.code}`); await S.net.remove(`hands/${S.code}`);
  await S.net.update(`rooms/${S.code}`,{game:null,answers:null,progress:null,actions:null,"meta/status":"lobby"});
}
async function award(uids,n,win){
  for(const u of uids){ if(!S.players[u]) continue;
    await S.net.tx(R(`players/${u}/pts`),c=>(c||0)+n);
    if(win) await S.net.tx(R(`players/${u}/wins`),c=>(c||0)+1); }
}
function endButtons(){
  if(tourOn()){ const t=S.meta.tour, nx=t.list[t.idx+1];
    return tourTable()+(S.host?`<div class="actions"><button class="btn primary" data-end="tnext">${nx?`Next: ${GAMES[nx].name} (${t.idx+2}/${t.list.length})`:"Crown the champion 👑"}</button><button class="btn ghost" data-end="tend">End tournament</button></div>`:`<p class="note">Waiting for the host to start the next tournament game…</p>`); }
  return S.host?`<div class="actions"><button class="btn primary" data-end="again">Play again</button><button class="btn ghost" data-end="lobby">Change game</button></div>`:`<p class="note">Waiting for the host to start the next game…</p>`; }
function bindEnd(st){ st.querySelectorAll("[data-end]").forEach(b=>b.onclick=async()=>{ const a=b.dataset.end; b.disabled=true;
  if(a==="again") return startGame(); if(a==="tnext"){ if(!Host.on) Host.start(); return Host.run(async()=>{ await tourScore(); await tourNext(); }).finally(()=>{ b.disabled=false; }); }
  if(a==="tend"){ await S.net.set(R("meta/tour"),null); return toLobby(); } return toLobby(); }); }
function onGameChange(old,g){
  if(!g) return;
  if(g.phase==="over"){ recordResult(g); applyElo(g); }
  const eng=ENG[g.kind]; eng&&eng.onChange&&eng.onChange(old,g);
}

/* ================= Host engine ================= */
const Host={on:false,iv:null,unsub:null,q:Promise.resolve(),cache:null,
  start(){ if(this.on) return; this.on=true; this.cache=null; this.hb=setInterval(()=>syncLobby(true),60000); setTimeout(()=>syncLobby(true),300);
    this.unsub=S.net.onChild(R("actions"),(k,a)=>this.run(()=>this.action(k,a)));
    this.iv=setInterval(()=>this.run(()=>this.tick()),400); },
  stop(){ this.on=false; clearInterval(this.iv); clearInterval(this.hb); this.unsub&&this.unsub(); this.unsub=null; this.cache=null; },
  run(fn){ this.q=this.q.then(()=>this.on?fn():null).catch(e=>console.error(e)); return this.q; },
  async action(k,a){ await S.net.remove(R("actions/"+k)); if(!a||!S.game||S.meta.status!=="playing") return; const e=ENG[S.game.kind]; e&&e.hostAction&&await e.hostAction(a); },
  async tick(){ if(!S.game||!S.meta||S.meta.status!=="playing") return;
    if(S.game.phase==="over"){ if(S.game.elo===undefined&&!S.game.eloDone){ const g2=clone(S.game); g2.eloDone=true; const d=await computeElo(g2); if(d) g2.elo=d; await setGame(g2); } await tourScore();
      if(tourOn()&&S.game.tourDone&&S.game.tourNextAt&&now()>S.game.tourNextAt) await tourNext();
      return; } const e=ENG[S.game.kind]; e&&e.hostTick&&await e.hostTick(); }
};
async function setGame(g){ S.game=g; refresh(); await S.net.set(R("game"),g); }
const act=(type,payload)=>S.net.push(R("actions"),Object.assign({u:S.uid,type,ts:now()},payload||{}));

/* client clock: count-downs and bars */
setInterval(()=>{
  document.querySelectorAll("[data-ends]").forEach(el=>{
    const end=+el.dataset.ends, start=+(el.dataset.start||0), total=+(el.dataset.total||0), left=Math.max(0,(end-now())/1000);
    const b=el.querySelector("b"); if(b) b.textContent=Math.ceil(left);
    const bar=el.querySelector(".bar i"); if(bar&&total) bar.style.width=Math.min(100,100*left/total)+"%";
    el.classList.toggle("low",left<=5&&left>0);
    if(left<=5&&left>0&&el.dataset.tick!==String(Math.ceil(left))&&el.dataset.sound==="1"){ el.dataset.tick=String(Math.ceil(left)); SFX.play("tick"); }
  });
  if(S.view==="room"&&S.game){ const e=ENG[S.game.kind]; e&&e.clientTick&&e.clientTick(); }
  if(S.view==="room") paintTyping();
},200);
const clockHTML=(id,ends,total,sound)=>`<div class="clock" id="${id}" data-ends="${ends}" data-total="${total}" data-sound="${sound?1:0}"><b>${Math.ceil(Math.max(0,(ends-now())/1000))}</b><span class="bar"><i></i></span></div>`;

/* ================= Shared bits for the Guess the Player games ================= */
const OBF=0x2BAD;
const enc=id=>((id*7919+12345)^OBF), dec=x=>((x^OBF)-12345)/7919;
function ccSearch(inputEl,sugEl,onPick,isUsed){
  let idx=0,list=[];
  const pick=p=>{ inputEl.value=""; sugEl.hidden=true; idx=0; onPick(p); };
  const paint=()=>{ const v=inputEl.value; list=CC.search(v); if(!v.trim()){ sugEl.hidden=true; return; }
    sugEl.innerHTML=list.length?list.map((p,i)=>`<button type="button" class="sug" aria-selected="${i===idx}" data-i="${i}"><span class="n">${E(p.name)}</span><span class="d">${isUsed(p)?"Guessed":E(CC.COUNTRIES[p.k].flag+" "+CC.lastClub(p))}</span></button>`).join(""):`<div class="sug none">No player by that name</div>`;
    sugEl.hidden=false; sugEl.querySelectorAll("[data-i]").forEach(b=>b.onmousedown=e=>{ e.preventDefault(); pick(list[+b.dataset.i]); }); };
  inputEl.oninput=()=>{ idx=0; paint(); };
  inputEl.onkeydown=e=>{ if(e.key==="ArrowDown"){ e.preventDefault(); idx=Math.min(idx+1,list.length-1); paint(); } else if(e.key==="ArrowUp"){ e.preventDefault(); idx=Math.max(0,idx-1); paint(); } else if(e.key==="Enter"){ e.preventDefault(); if(list[idx]) pick(list[idx]); } else if(e.key==="Escape") sugEl.hidden=true; };
  inputEl.onblur=()=>setTimeout(()=>{ sugEl.hidden=true; },150);
}
function ccRow(p,secret,rank,label,latest){
  const t=CC.tone(rank);
  return `<div class="row${latest?" latest":""}${rank<=50?" hot":""}" style="--t:var(${t})"><span class="fill" style="width:${CC.fillPct(rank)}%;background:var(${t})"></span><div class="who"><span class="nm">${E(label)}</span>${p.id===secret.id?"":CC.chipHTML(CC.links(secret,p))}</div><span class="rk" style="color:var(${t})">${CC.fmt(rank)}</span></div>`;
}
function closerPick(ctx,best,used){
  const target=Math.max(2,Math.floor(best/2));
  for(const maxTier of [0,1,2]){ let pick=null,bd=Infinity; const lo=maxTier<2?Math.max(2,Math.floor(target/2)):2;
    for(let r=lo;r<best;r++){ const p=ctx.order[r-1]; if(used(p)||p.tier>maxTier) continue; const d=Math.abs(r-target); if(d<bd){ bd=d; pick=p; } }
    if(pick) return pick; }
  return null;
}
function revealCard(secret){
  const c=CC.COUNTRIES[secret.k];
  return `<div class="result"><div class="eyebrow">The secret player</div><h2>${E(secret.name)}</h2>
    <div class="facts"><span>${c.flag} ${E(c.name)}</span><span>${E(CC.POSNAME[secret.pos])}</span><span>Born ${secret.born}</span></div>
    <div class="career">${CC.careerText(secret).map(x=>`<span>${E(x.n)}${x.y?`<i>${E(x.y)}</i>`:""}</span>`).join("")}</div></div>`;
}

const ENG={};

/* ================= Guess the Player · race or team ================= */
const GU_WAIT=20000;
const CCR={key:null,turnKey:null,len:0};
function ccCtx(g){
  if(CCR.key!==g.at){ CCR.key=g.at; CCR.secret=CC.PLAYERS[dec(g.sx)]; CCR.ctx=CC.rankFor(CCR.secret); CCR.mine=ss.get(`arc-cc-${S.code}-${g.at}`,{ids:[],hints:0}); CCR.last=null; CCR.pending=false; CCR.len=0; CCR.turnKey=null; }
  return CCR;
}
ENG.close={
  async start(set){
    const lv=+set.level;
    const th=THEMES[set.theme]||THEMES.all;
    let pool=CC.PLAYERS.filter(p=>p.tier<=lv&&p.clubs.size>=2&&(set.era==="all"||(set.era==="modern"?p.born>=1990:p.born<1990))&&fitsTheme(th,p.id));
    if(pool.length<5) pool=CC.PLAYERS.filter(p=>p.tier<=1&&fitsTheme(th,p.id));
    if(!pool.length) pool=CC.PLAYERS.slice(0,500);
    const g={theme:set.theme||"all",kind:"close",at:now(),sx:enc(pickOne(pool).id),players:onlineUids(),phase:"play",mode:set.mode==="coop"?"coop":"race"};
    if(g.mode==="coop"){ g.order=shuffle(g.players.slice()); g.turn=0; g.secs=+set.secs||30; g.deadline=now()+2500+g.secs*1000; }
    return g;
  },
  async hostTick(){
    const g=S.game; if(g.phase!=="play") return;
    if(g.gu&&g.gu.st==="pending"&&now()-g.gu.ts>GU_WAIT){ const g2=clone(g); g2.gu.st="rejected"; g2.gu.by=""; await setGame(g2); return; }
    if(g.mode==="coop") return this.coopTick();
    if(g.players.some(u=>S.progress[u]&&S.progress[u].done)) return this.finish();
    if(g.players.some(u=>S.progress[u])&&!this.stillIn(g).length) return this.finish();
  },
  /* ---- give up = a request to the other players ---- */
  stillIn(g){ const t=now(); return arr(g.players).filter(u=>{ const p=S.players[u]; if(!p) return false; const pr=S.progress[u]||{};
    if(g.mode!=="coop"&&(pr.done||pr.gaveUp)) return false; return p.online||(t-(p.seen||0)<120000); }); },
  voters(g){ return this.stillIn(g).filter(u=>u!==g.gu.from&&S.players[u].online); },
  async guAction(a){
    const g=clone(S.game); if(g.phase!=="play") return;
    if(a.type==="gu_req"){
      if(g.gu&&g.gu.st==="pending") return;
      g.gu={from:a.u,ts:now(),st:"pending",votes:{}};
      if(!this.voters(g).length){ if(g.mode==="coop"){ g.gu=null; await setGame(g); return this.finish({draw:true}); } g.gu.st="alone"; await setGame(g); return; }
      await setGame(g); sys(`🏳️ ${pname(a.u)} asks to give up. Waiting for an answer…`); return;
    }
    if(a.type==="gu_vote"){
      if(!g.gu||g.gu.st!=="pending"||a.u===g.gu.from) return;
      g.gu.votes=g.gu.votes||{}; g.gu.votes[a.u]=a.v;
      if(a.v==="n"){ g.gu.st="rejected"; g.gu.by=a.u; await setGame(g); sys(`💪 ${pname(a.u)} wants to keep playing`); return; }
      if(this.voters(g).every(u=>g.gu.votes[u]==="y")){ g.gu.st="accepted"; await setGame(g); return this.finish({draw:true}); }
      await setGame(g); return;
    }
    if(a.type==="gu_clear"&&g.gu&&g.gu.from===a.u){ g.gu=null; await setGame(g); }
  },
  async finish(o){
    const g=clone(S.game); if(g.phase!=="play") return;
    g.phase="over"; g.gu=null; if(o&&o.draw) g.draw=true;
    if(g.mode!=="coop"&&!g.draw){ const solvers=g.players.filter(u=>S.progress[u]&&S.progress[u].done).sort((a,b)=>S.progress[a].t-S.progress[b].t); g.winner=solvers[0]||""; }
    await setGame(g);
    // the answer is shown on the result card only; never in chat
    if(g.draw){ const ps=arr(g.players).filter(u=>S.players[u]); await award(ps,1,false); sys(`🤝 Draw! Everyone agreed to stop. The answer is on screen.`); }
    else if(g.winner){
      await award([g.winner],3,true);
      if(g.mode==="coop"){ await award(g.order.filter(u=>u!==g.winner),1,false); sys(`🤝 Team win! ${pname(g.winner)} found it after ${arr(g.guesses).length} team guess${arr(g.guesses).length===1?"":"es"}`); }
      else sys(`🏁 ${pname(g.winner)} found the secret player first and wins the race!`);
    } else sys(`Round over. The answer is on screen.`);
  },
  /* ---- team mode (host side) ---- */
  coopAdvance(g){
    const n=g.order.length; let t=g.turn;
    for(let i=0;i<n;i++){ t=(t+1)%n; const u=g.order[t]; if(S.players[u]&&S.players[u].online) break; }
    g.turn=t; g.deadline=now()+g.secs*1000;
  },
  async coopTick(){
    const g0=S.game, cur=g0.order[g0.turn], here=S.players[cur]&&S.players[cur].online, started=g0.deadline-g0.secs*1000;
    if(now()>g0.deadline||(!here&&now()>started+3000)){
      const g=clone(g0); this.coopAdvance(g); await setGame(g);
      if(g.order.length>1) sys(`⏱ ${pname(cur)} ${here?"ran out of time":"isn't here"}. ${pname(g.order[g.turn])}'s turn`);
    }
  },
  async hostAction(a){
    if(a.type&&a.type.startsWith("gu_")) return this.guAction(a);
    const g0=S.game; if(g0.mode!=="coop"||g0.phase!=="play"||g0.order[g0.turn]!==a.u) return;
    const g=clone(g0); g.guesses=arr(g.guesses);
    const c=ccCtx(g), used=x=>g.guesses.some(y=>y.id===x.id); let id;
    if(a.type==="ccguess") id=a.id;
    else if(a.type==="cchint"){ if(g.guesses.some(x=>x.h)) return; const best=g.guesses.length?Math.min(...g.guesses.map(x=>c.ctx.ranks[x.id])):CC.N+1; if(best<=2) return; const p=closerPick(c.ctx,best,used); if(!p) return; id=p.id; }
    else return;
    if(!CC.PLAYERS[id]||g.guesses.some(x=>x.id===id)) return;
    g.guesses.push({id,u:a.u,h:a.type==="cchint"?1:0});
    if(id===c.secret.id){ g.winner=a.u; await setGame(g); return this.finish(); }
    this.coopAdvance(g); await setGame(g);
  },
  /* ---- race mode (each player guesses on their own device) ---- */
  save(g){
    const c=ccCtx(g); ss.set(`arc-cc-${S.code}-${g.at}`,c.mine);
    const ids=c.mine.ids, best=ids.length?Math.min(...ids.map(i=>c.ctx.ranks[i])):0, done=ids.includes(c.secret.id);
    const prev=S.progress[S.uid]||{};
    S.net.set(R(`progress/${S.uid}`),{g:ids.length,b:best,h:c.mine.hints,done,gaveUp:!!c.mine.gaveUp,t:done?(prev.t||now()-g.at):0});
    return {best,done,prevBest:prev.b||0};
  },
  guess(p){
    const g=S.game, c=ccCtx(g);
    if(g.phase!=="play") return;
    if(g.mode==="coop"){
      if(g.order[g.turn]!==S.uid){ this.fb("Wait for your turn.",true); return; }
      if(arr(g.guesses).some(x=>x.id===p.id)){ this.fb(`${p.name} is already on the team list.`,true); return; }
      if(c.pending) return; c.pending=true; this.fb(""); act("ccguess",{id:p.id}); return;
    }
    if(c.mine.ids.includes(p.id)){ this.fb(`${p.name} is already on your list.`,true); return; }
    c.mine.ids.push(p.id); c.last=p.id;
    const r=this.save(g), rank=c.ctx.ranks[p.id];
    if(r.done){ SFX.play("win"); confetti(); { const n=c.mine.ids.length; sys(`🎯 ${S.profile.name} found the secret player in ${n} guess${n===1?"":"es"}!`); } }
    else { SFX.play(rank<=50?"ok":"draw"); if(r.best<=10&&(!r.prevBest||r.prevBest>10)) sys(`🔥 ${S.profile.name} is in the top 10!`); }
    this.fb(""); refresh();
  },
  askGiveUp(){
    const g=S.game, c=ccCtx(g); if(g.phase!=="play"||c.mine.gaveUp) return;
    if(g.gu&&g.gu.st==="pending") return;
    act("gu_req"); this.fb(g.mode==="coop"?"Asking the team…":"Asking the other players…");
  },
  giveUpAlone(){
    const g=S.game, c=ccCtx(g); if(c.mine.gaveUp) return;
    c.mine.gaveUp=true; this.save(g);
    const others=this.stillIn(g).filter(u=>u!==S.uid);
    sys(`🏳️ ${S.profile.name} gave up${others.length?` · ${others.map(pname).join(" & ")} keep${others.length===1?"s":""} playing`:""}`);
    act("gu_clear"); refresh();
  },
  paintGU(){
    const g=S.game, gu=g&&g.gu, me=S.uid;
    const close=()=>{ const o=q("gu-dlg"); if(o) o.remove(); };
    if(!gu||g.phase!=="play"){ close(); return; }
    const show=(key,html,bind)=>{ let o=q("gu-dlg"); if(o&&o.dataset.k===key) return o; if(o) o.remove();
      o=document.createElement("div"); o.className="overlay"; o.id="gu-dlg"; o.dataset.k=key;
      o.innerHTML=`<div class="dialog gu" role="alertdialog" aria-modal="true" aria-labelledby="gu-t">${html}</div>`; document.body.appendChild(o); bind(o); return o; };
    const secs=()=>Math.max(0,Math.ceil((gu.ts+GU_WAIT-now())/1000));
    if(gu.st==="pending"&&gu.from!==me){
      const can=this.voters(g).includes(me);
      if(!can){ close(); return; }
      if((gu.votes||{})[me]){ close(); return; }
      const o=show("ask"+gu.ts,`<h3 id="gu-t">🏳️ ${E(pname(gu.from))} wants to give up</h3>
        <p style="margin:0">${g.mode==="coop"?"End the game now? Nobody wins and the answer is revealed.":"Accept and the game ends in a <b>draw</b>. Refuse and you keep playing: if you find the player, you win."}</p>
        <p class="note" style="margin:0" id="gu-left"></p>
        <div class="actions"><button class="btn primary" data-v="y">🤝 ${g.mode==="coop"?"Yes, stop":"Accept draw"}</button><button class="btn" data-v="n">💪 Keep playing</button></div>`,
        o=>{ o.querySelectorAll("[data-v]").forEach(b=>b.onclick=()=>{ act("gu_vote",{v:b.dataset.v}); o.remove(); }); SFX.play("turn"); });
      const l=o.querySelector("#gu-left"); if(l) l.textContent=`No answer in ${secs()}s counts as “keep playing”.`;
      return;
    }
    if(gu.from===me&&(gu.st==="rejected"||gu.st==="alone")){
      if(g.mode==="coop"){ show("rej"+gu.ts,`<h3 id="gu-t">💪 The team wants to keep going</h3><p style="margin:0">${gu.by?`${E(pname(gu.by))} said no.`:"Nobody answered in time."} Keep guessing together!</p><div class="actions"><button class="btn primary" data-ok>OK</button></div>`,
        o=>{ o.querySelector("[data-ok]").onclick=()=>{ act("gu_clear"); o.remove(); }; }); return; }
      if(gu.st==="alone"){ close(); this.giveUpAlone(); return; }
      show("rej"+gu.ts,`<h3 id="gu-t">💪 ${gu.by?`${E(pname(gu.by))} wants to keep playing`:"No answer"}</h3>
        <p style="margin:0">${gu.by?"They refused the draw.":"Nobody answered in time."} You can give up alone: they keep playing, and you'll see the answer when the round ends.</p>
        <div class="actions"><button class="btn primary" data-a="alone">🏳️ Give up alone</button><button class="btn" data-a="stay">Keep playing</button></div>`,
        o=>{ o.querySelector('[data-a="alone"]').onclick=()=>{ o.remove(); this.giveUpAlone(); }; o.querySelector('[data-a="stay"]').onclick=()=>{ o.remove(); act("gu_clear"); this.fb(""); }; SFX.play("bad"); });
      return;
    }
    if(gu.from===me&&gu.st==="pending"){ this.fb(`⏳ Waiting for an answer to your give-up request… ${secs()}s`); close(); return; }
    close();
  },
  fb(t,err){ const f=q("cc-fb"); if(f){ f.textContent=t; f.className="feedback"+(err?" err":""); } },
  overHTML(g){
    const head=g.draw?"🤝 Draw · everyone agreed to stop":g.winner?(g.mode==="coop"?`🤝 Team win · found by ${E(pname(g.winner))}`:`🏁 ${E(pname(g.winner))} wins the race`):"Nobody found it this time";
    return `<div class="prompt"><span class="who">Guess the Player · ${g.mode==="coop"?"team mode":"race"}</span><span class="cat">${head}</span></div>
      <div id="cc-reveal"></div><div class="section-label"><span>${g.mode==="coop"?"Team guesses":"Final standings"}</span></div><div class="${g.mode==="coop"?"list":"ol-board"}" id="cc-board"></div>
      <div class="section-label"><span>Closest players</span></div><div class="nearest" id="cc-near"></div><div id="cc-end"></div>`;
  },
  render(st){
    const g=S.game, c=ccCtx(g), secret=c.secret;
    if(g.phase==="over"){
      if(skel(st,"cc-over-"+g.at,this.overHTML(g))){
        q("cc-reveal").innerHTML=revealCard(secret);
        q("cc-near").innerHTML=c.ctx.order.slice(1,11).map(p=>`<div class="near"><span class="r" style="color:var(${CC.tone(c.ctx.ranks[p.id])})">${c.ctx.ranks[p.id]}</span><div><div class="nm">${E(p.name)}</div><div class="why">${E(CC.whyText(secret,p))}</div></div></div>`).join("");
        q("cc-end").innerHTML=endButtons(); bindEnd(st);
      }
      if(g.mode==="coop") this.teamList(g); else this.board();
      return;
    }
    return g.mode==="coop"?this.renderCoop(st):this.renderRace(st);
  },
  renderRace(st){
    const g=S.game, c=ccCtx(g), secret=c.secret, mine=c.mine, inGame=g.players.includes(S.uid);
    if(skel(st,"cc-play-"+g.at,`<div class="prompt"><span class="who">Guess the Player · race${themeTag(g)}</span><span class="cat">First to find the secret footballer wins</span></div>
      <div class="ol-board" id="cc-board"></div>
      ${inGame?`<div class="search"><input id="cc-in" type="text" autocomplete="off" spellcheck="false" placeholder="Type a player's name…" aria-label="Guess a player"><div class="suggest" id="cc-sug" role="listbox" hidden></div></div>
      <div class="actions"><button class="btn" id="cc-hint">Closer player</button><button class="btn ghost" id="cc-give">Give up</button></div>`
      :`<div class="ol-note">You joined during this round. You'll play from the next one. Watch the race and chat meanwhile.</div>`}
      <div class="feedback" id="cc-fb" aria-live="polite"></div>
      <div class="section-label"><span>Your guesses, closest first</span><span id="cc-best"></span></div>
      <div class="list" id="cc-list"></div>`)){
      if(inGame){
        ccSearch(q("cc-in"),q("cc-sug"),p=>this.guess(p),p=>mine.ids.includes(p.id));
        q("cc-hint").onclick=()=>{ if(mine.hints>=1) return; const best=mine.ids.length?Math.min(...mine.ids.map(i=>c.ctx.ranks[i])):CC.N+1;
          if(best<=2){ this.fb("You're as close as a hint can get you.",true); return; }
          const p=closerPick(c.ctx,best,x=>mine.ids.includes(x.id)); if(!p) return; mine.hints++; this.guess(p); this.fb(`Hint: ${p.name} is #${c.ctx.ranks[p.id]}.`); };
        q("cc-give").onclick=()=>this.askGiveUp();
      }
      if(q("cc-end")) q("cc-end").onclick=()=>Host.run(()=>this.finish());
      if(q("cc-in")) q("cc-in").focus();
    }
    const done=mine.ids.includes(secret.id)||mine.gaveUp;
    const asking=g.gu&&g.gu.from===S.uid&&g.gu.st==="pending";
    if(q("cc-in")){ q("cc-in").disabled=done; q("cc-in").placeholder=mine.gaveUp?"You gave up. The answer appears when the round ends.":"Type a player's name…"; q("cc-hint").disabled=done||mine.hints>=1; q("cc-hint").textContent=mine.hints>=1?"Hint used (1 per game)":"Closer player"; q("cc-give").disabled=done||asking; q("cc-give").textContent=asking?"Waiting for answer…":"Give up"; }
    this.paintGU();
    const ids=mine.ids, sorted=[...ids].sort((a,b)=>c.ctx.ranks[a]-c.ctx.ranks[b]);
    const lat=c.last!=null&&ids.length>1, order=lat?[c.last,...sorted]:sorted;
    q("cc-list").innerHTML=order.map((id,i)=>{ const p=CC.PLAYERS[id]; return ccRow(p,secret,c.ctx.ranks[id],(i===0&&lat?"Latest · ":"")+p.name,i===0&&lat); }).join("")||`<div class="empty">Each guess shows how close it is to the secret player: #${CC.fmt(CC.N)} means no link, #1 is the answer.</div>`;
    q("cc-best").textContent=ids.length?"Best #"+Math.min(...ids.map(i=>c.ctx.ranks[i])):"";
    this.board();
  },
  renderCoop(st){
    const g=S.game, c=ccCtx(g), inGame=g.order.includes(S.uid), my=g.order[g.turn]===S.uid;
    if(skel(st,"cc-coop-"+g.at,`<div class="prompt"><span class="who">Guess the Player · team mode${themeTag(g)}</span><span class="cat" id="cq-who"></span></div>
      <div class="seats" id="cq-seats"></div>
      <div id="cq-clock"></div>
      ${inGame?`<div class="search"><input id="cc-in" type="text" autocomplete="off" spellcheck="false" aria-label="Guess a player"><div class="suggest" id="cc-sug" role="listbox" hidden></div></div>
      <div class="actions"><button class="btn" id="cq-hint">Closer player (uses your turn)</button><button class="btn ghost" id="cc-give">Give up (ask the team)</button></div>`
      :`<div class="ol-note">You joined during this round. You'll play from the next one.</div>`}
      <div class="feedback" id="cc-fb" aria-live="polite"></div>
      <div class="section-label"><span>Team guesses, closest first</span><span id="cq-best"></span></div>
      <div class="list" id="cc-board"></div>`)){
      if(inGame){
        ccSearch(q("cc-in"),q("cc-sug"),p=>this.guess(p),p=>arr(S.game.guesses).some(x=>x.id===p.id));
        q("cq-hint").onclick=()=>{ if(S.game.order[S.game.turn]!==S.uid||c.pending||arr(S.game.guesses).some(x=>x.h)) return; c.pending=true; act("cchint"); };
        q("cc-give").onclick=()=>this.askGiveUp();
      }
    }
    if(q("cc-give")){ const asking=g.gu&&g.gu.st==="pending"; q("cc-give").disabled=!!asking; q("cc-give").textContent=asking&&g.gu.from===S.uid?"Waiting for the team…":"Give up (ask the team)"; }
    this.paintGU();
    const cur=g.order[g.turn];
    q("cq-who").textContent=my?"Your turn: make a guess":`${pname(cur)} is guessing…`;
    q("cq-seats").innerHTML=g.order.map((u,i)=>`<span class="seat${i===g.turn?" on":""}">${E(pav(u))} ${E(pname(u))}${S.players[u]&&S.players[u].online?"":" 💤"}</span>`).join("");
    const ck=q("cq-clock"); if(ck.dataset.d!==String(g.deadline)){ ck.dataset.d=String(g.deadline); ck.innerHTML=clockHTML("cq-c",g.deadline,g.secs,my); }
    if(q("cc-in")){ const was=q("cc-in").disabled, dis=!my||c.pending; q("cc-in").disabled=dis; { const used=arr(g.guesses).some(x=>x.h); q("cq-hint").disabled=dis||used; q("cq-hint").textContent=used?"Team hint used (1 per game)":"Closer player (uses your turn)"; }
      q("cc-in").placeholder=my?"Your guess…":`Wait: ${pname(cur)} is guessing`; if(was&&!dis) q("cc-in").focus(); }
    this.teamList(g);
  },
  teamList(g){
    const c=ccCtx(g), el=q("cc-board"); if(!el) return;
    const gs=arr(g.guesses), last=gs[gs.length-1], sorted=[...gs].sort((a,b)=>c.ctx.ranks[a.id]-c.ctx.ranks[b.id]);
    const order=gs.length>1&&g.phase==="play"?[last,...sorted]:sorted;
    el.innerHTML=order.map((x,i)=>{ const p=CC.PLAYERS[x.id], lat=i===0&&gs.length>1&&g.phase==="play"; return ccRow(p,c.secret,c.ctx.ranks[x.id],`${lat?"Latest · ":""}${p.name} · ${pname(x.u)}${x.h?" (hint)":""}`,lat); }).join("")||`<div class="empty">One shared list for the whole team. Each guess shows how close it is: #${CC.fmt(CC.N)} means no link, #1 is the answer.</div>`;
    const b=q("cq-best"); if(b) b.textContent=gs.length?"Best #"+Math.min(...gs.map(x=>c.ctx.ranks[x.id])):"";
  },
  board(){
    const g=S.game, el=q("cc-board"); if(!el||g.mode==="coop") return;
    const rows=g.players.map(u=>({u,p:S.progress[u]||{}})).sort((a,b)=>{
      const A=a.p,B=b.p; if(!!A.done!==!!B.done) return A.done?-1:1; if(A.done) return A.t-B.t; if(!!A.gaveUp!==!!B.gaveUp) return A.gaveUp?1:-1; return (A.b||1e9)-(B.b||1e9); });
    el.innerHTML=rows.map(({u,p})=>`<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${p.done?`✓ found it · ${p.g} guess${p.g===1?"":"es"}${p.h?` · ${p.h} hints`:""}`:p.gaveUp?"gave up":p.g?`best #${CC.fmt(p.b)} · ${p.g} guess${p.g===1?"":"es"}`:"thinking…"}</span>${p.done&&u===g.winner?`<span class="medal">🏆</span>`:""}</div>`).join("");
  },
  clientTick(){ const g=S.game; if(g&&g.kind==="close"&&g.gu&&g.phase==="play") this.paintGU(); },
  onChange(old,g){
    const c=ccCtx(g);
    if(old&&old.phase==="play"&&g.phase==="over"){
      if(g.draw) SFX.play("ok"); else if(g.mode==="coop"&&g.winner){ SFX.play("win"); confetti(); }
      else if(g.winner===S.uid){ SFX.play("win"); confetti(); }
      else if(g.winner) SFX.play("bad");
      return;
    }
    if(g.mode!=="coop"||g.phase!=="play") return;
    const gs=arr(g.guesses);
    if(gs.length>CCR.len){ const x=gs[gs.length-1]; if(old) SFX.play(c.ctx.ranks[x.id]<=50?"ok":"draw"); }
    CCR.len=gs.length;
    const k=g.turn+"|"+g.deadline;
    if(CCR.turnKey!==k){ CCR.turnKey=k; c.pending=false; if(g.order[g.turn]===S.uid&&old){ SFX.play("turn"); } }
  }
};

/* ================= 30 Seconds & Letter Rush · simultaneous ================= */
function themePools(th){
  if(!th.t) return {c1:BIG_CLUBS.slice(0,30),c2:BIG_CLUBS,nats:BIG_NATS,lgs:BIG_LEAGUES,coaches:BIG_COACHES};
  const cf={},nf={},lf={},kf={};
  PLAYERS.forEach(p=>{ if(p.tier>1||!th.t(p)) return; p.clubs.forEach(c=>cf[c]=(cf[c]||0)+1); nf[p.k]=(nf[p.k]||0)+1; p.leagues.forEach(l=>lf[l]=(lf[l]||0)+1); p.coaches.forEach(c=>kf[c]=(kf[c]||0)+1); });
  const top=(o,n)=>Object.keys(o).sort((a,b)=>o[b]-o[a]).slice(0,n).map(Number);
  const r={c1:top(cf,25),c2:top(cf,45),nats:top(nf,15),lgs:top(lf,10),coaches:top(kf,12)};
  for(const k in r) if(!r[k].length) r[k]=k==="nats"?BIG_NATS:k==="lgs"?BIG_LEAGUES:k==="coaches"?BIG_COACHES:BIG_CLUBS;
  return r;
}
function makeSpec(th){
  th=th||THEMES.all; const P=themePools(th);
  for(let tries=0;tries<300;tries++){
    const r=Math.random(), c1=()=>pickOne(P.c1), c2=()=>pickOne(P.c2); let s;
    if(r<.16) s={t:"club",a:c1()};
    else if(r<.42){ s={t:"club2",a:c2(),b:c2()}; if(s.a===s.b) continue; }
    else if(r<.56){ s={t:"natLeague",a:pickOne(P.nats),b:pickOne(P.lgs)}; if(s.a===s.b) continue; }
    else if(r<.70) s={t:"natClub",a:pickOne(P.nats),b:c2()};
    else if(r<.82) s={t:"coach",a:pickOne(P.coaches)};
    else if(r<.90) s={t:"posClub",g:pickOne(["Goalkeeper","Defender","Forward"]),a:c1()};
    else if(r<.95) s={t:"uclClub",a:c1()};
    else s={t:"ballon"};
    const ans=PLAYERS.filter(specCat(s,th).pred);
    if(ans.filter(p=>p.tier<=1).length>=(th.t?4:5)&&ans.length<=400) return s;
  }
  return {t:"club",a:clubIdx("Real Madrid")};
}
function specCat(s,th){
  const base=specCat0(s); if(!th||!th.t) return base;
  return {title:base.title,pred:p=>th.t(p)&&base.pred(p)};
}
function specCat0(s){
  const C=CLUBS,K=COUNTRIES; let conds,title;
  switch(s.t){
    case "letter": return letterCategory(s.L);
    case "club": conds=[COND.club(s.a)]; title=`Played for ${C[s.a].name}`; break;
    case "club2": conds=[COND.club(s.a),COND.club(s.b)]; title=`Played for ${C[s.a].name} and ${C[s.b].name}`; break;
    case "natLeague": conds=[COND.nation(s.a),COND.league(s.b)]; title=`${K[s.a].flag} ${K[s.a].name} players who played in ${leagueName(s.b)}`; break;
    case "natClub": conds=[COND.nation(s.a),COND.club(s.b)]; title=`${K[s.a].flag} ${K[s.a].name} players who played for ${C[s.b].name}`; break;
    case "coach": conds=[COND.coach(s.a)]; title=`Played under ${COACHES[s.a]}`; break;
    case "posClub": conds=[COND.pos(s.g),COND.club(s.a)]; title=`${s.g}s who played for ${C[s.a].name}`; break;
    case "uclClub": conds=[COND.ucl(),COND.club(s.a)]; title=`Champions League winners who played for ${C[s.a].name}`; break;
    default: conds=[COND.ballon()]; title="Ballon d'Or winners";
  }
  return {title,pred:p=>conds.every(c=>c.test(p))};
}
function timedEngine(kind){
  const T={mine:null,key:null};
  const myKey=g=>`arc-ans-${S.code}-${g.startsAt}`;
  const mine=g=>{ if(T.key!==g.startsAt){ T.key=g.startsAt; T.mine=ss.get(myKey(g),[]); } return T.mine; };
  return {
    async start(set){
      const total=+set.rounds, specs=[];
      const th=THEMES[set.theme]||THEMES.all;
      if(kind==="letters"){ let ok=LETTER_OK.filter(L=>!th.t||PLAYERS.filter(p=>p.tier<=1&&th.t(p)&&p.starts.has(L.toLowerCase())).length>=8); if(ok.length<3) ok=LETTER_OK; const pool=shuffle(ok.slice()); for(let i=0;i<total;i++) specs.push({t:"letter",L:pool[i%pool.length]}); }
      else { const seen=new Set(); let n=0; while(specs.length<total&&n++<60){ const s=makeSpec(th), k=JSON.stringify(s); if(seen.has(k)) continue; seen.add(k); specs.push(s); } while(specs.length<total) specs.push(makeSpec(th)); }
      const t=now()+4000;
      return {theme:set.theme||"all",kind,at:now(),round:0,total,specs,secs:+set.secs,scoring:set.scoring,phase:"play",startsAt:t,endsAt:t+set.secs*1000,scores:{},res:{},players:onlineUids()};
    },
    async hostTick(){
      const g=S.game;
      if(g.phase==="play"&&now()>g.endsAt+1500) await this.score();
      else if(g.phase==="results"&&now()>g.nextAt) await this.next();
    },
    async score(){
      const g=clone(S.game); if(g.phase!=="play") return;
      const r=g.round, ans=S.answers[r]||{}, lists={};
      Object.keys(ans).forEach(u=>lists[u]=arr(ans[u]));
      const cnt={}; Object.values(lists).forEach(l=>l.forEach(id=>cnt[id]=(cnt[id]||0)+1));
      const multi=Object.keys(lists).length>1&&g.scoring==="unique";
      const res={}; const us=[...new Set([...g.players,...Object.keys(lists)])];
      us.forEach(u=>{ const l=lists[u]||[]; let p=0; const uq=[]; l.forEach(id=>{ if(multi&&cnt[id]===1){ p+=2; uq.push(id); } else p+=1; }); res[u]={p,uq,n:l.length}; g.scores=g.scores||{}; g.scores[u]=(g.scores[u]||0)+p; });
      g.res=g.res||{}; g.res["r"+r]=res; g.phase="results"; g.nextAt=now()+30000;
      await setGame(g);
      const top=Object.entries(res).sort((a,b)=>b[1].p-a[1].p)[0];
      if(top&&top[1].p) sys(`Round ${r+1}: ${pname(top[0])} scored most (+${top[1].p})`);
    },
    async next(){
      const g=clone(S.game); if(g.phase!=="results") return;
      if(g.round+1>=g.total){
        g.phase="over"; await setGame(g);
        const sc=g.scores||{}, best=Math.max(0,...Object.values(sc)); const win=Object.keys(sc).filter(u=>sc[u]===best&&best>0);
        if(win.length){ await award(win,2,true); sys(`🏆 ${win.map(pname).join(" & ")} won ${GAMES[kind].name} with ${best} points`); }
        return;
      }
      g.round++; g.phase="play"; g.startsAt=now()+4000; g.endsAt=g.startsAt+g.secs*1000; delete g.nextAt; await setGame(g);
    },
    submit(v){
      const g=S.game, cat=specCat(g.specs[g.round],themeOf(g)), fb=q("tm-fb"), list=mine(g);
      if(now()<g.startsAt||now()>g.endsAt) return;
      const r=resolve(v,cat.pred);
      if(!r){ fb.className="feedback err"; fb.textContent=`No player called “${v}” in the database.`; SFX.play("bad"); return; }
      if(!r.ok){ fb.className="feedback err"; fb.textContent=`${r.p.base} doesn't fit.`; SFX.play("bad"); return; }
      if(list.includes(r.p.id)){ fb.className="feedback err"; fb.textContent=`${r.p.base} is already on your list.`; return; }
      list.push(r.p.id); ss.set(myKey(g),list); S.net.set(R(`answers/${g.round}/${S.uid}`),list); track("names");
      fb.className="feedback ok"; fb.textContent=`✓ ${r.p.base}`; SFX.play("ok");
      this.paintMine(g);
    },
    paintMine(g){ const el=q("tm-mine"); if(!el) return; el.innerHTML=mine(g).slice().reverse().map(id=>`<span class="tag ok${PLAYERS[id].tier===2?" rare":""}">${E(PLAYERS[id].base)}</span>`).join(""); },
    render(st){
      const g=S.game, gm=GAMES[kind];
      if(g.phase==="over"){
        if(skel(st,`tm-over-${g.at}`,`<h3 class="view-title" style="font-size:34px">Full time</h3><div id="tm-stand"></div><div id="tm-end"></div>`)){
          const sc=g.scores||{}; q("tm-stand").innerHTML=`<div class="standings">${Object.keys(sc).sort((a,b)=>sc[b]-sc[a]).map(u=>`<div><span>${E(pav(u))} ${E(pname(u))}</span><b>${sc[u]}</b></div>`).join("")||"<div><span>No points scored</span><b>0</b></div>"}</div>`;
          q("tm-end").innerHTML=endButtons(); bindEnd(st);
          const best=Math.max(0,...Object.values(sc)); if(sc[S.uid]===best&&best>0){ SFX.play("win"); confetti(); }
        }
        return;
      }
      const cat=specCat(g.specs[g.round],themeOf(g));
      if(g.phase==="results"){
        if(skel(st,`tm-res-${g.startsAt}`,`<div class="prompt"><span class="who">${gm.name} · round ${g.round+1} of ${g.total} · results${themeTag(g)}</span><span class="cat">${E(cat.title)}</span></div>
            <div id="tm-res"></div><div class="field"><span>Big names nobody said</span><div class="tally" id="tm-miss"></div></div>
            <div class="section-label"><span>Total</span></div><div id="tm-tot"></div>
            <div class="actions">${S.host?`<button class="btn primary" id="tm-next">${g.round+1>=g.total?"Final results":"Next round"}</button>`:""}<span class="note" id="tm-auto"></span></div>`)){
          const res=(g.res||{})["r"+g.round]||{}, ans=S.answers[g.round]||{};
          const said=new Set(); Object.values(ans).forEach(l=>arr(l).forEach(id=>said.add(id)));
          q("tm-res").innerHTML=Object.keys(res).sort((a,b)=>res[b].p-res[a].p).map(u=>{ const l=arr(ans[u]), uq=new Set(arr(res[u].uq));
            return `<div class="ol-resrow"><div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${l.length} named</span><b class="pts">+${res[u].p}</b></div><div class="tally">${l.map(id=>`<span class="tag${uq.has(id)?" ok":""}" title="${uq.has(id)?"Only you said this: double points":"Someone else said it too"}">${E(PLAYERS[id].base)}${uq.has(id)?" ×2":""}</span>`).join("")||`<span class="note">Nothing this round</span>`}</div></div>`; }).join("");
          q("tm-miss").innerHTML=PLAYERS.filter(p=>cat.pred(p)&&p.tier===0&&!said.has(p.id)).slice(0,10).map(p=>`<span class="tag">${E(p.base)}</span>`).join("")||`<span class="note">You covered them all.</span>`;
          const sc=g.scores||{}; q("tm-tot").innerHTML=`<div class="standings">${Object.keys(sc).sort((a,b)=>sc[b]-sc[a]).map(u=>`<div><span>${E(pav(u))} ${E(pname(u))}</span><b>${sc[u]}</b></div>`).join("")}</div>`;
          if(q("tm-next")) q("tm-next").onclick=()=>Host.run(()=>this.next());
        }
        return;
      }
      const inGame=true;
      if(skel(st,`tm-play-${g.startsAt}`,`<div class="prompt"><span class="who">${gm.name} · round ${g.round+1} of ${g.total}${themeTag(g)}</span><span class="cat">${E(cat.title)}</span></div>
          <div class="ol-count" id="tm-count"></div>
          ${clockHTML("tm-clock",g.endsAt,g.secs,true)}
          <form class="answer" id="tm-form"><input id="tm-in" autocomplete="off" spellcheck="false" placeholder="Type a name, press Enter" aria-label="Player name"><button class="btn primary">Enter</button></form>
          <div class="feedback" id="tm-fb" aria-live="polite"></div>
          <div class="tally" id="tm-mine"></div>
          <div class="section-label"><span>Live</span><span>${g.scoring==="unique"?"Answers nobody else gives score double":"1 point per answer"}</span></div>
          <div class="ol-board" id="tm-live"></div>`)){
        q("tm-form").onsubmit=e=>{ e.preventDefault(); const v=q("tm-in").value; q("tm-in").value=""; if(v.trim()) this.submit(v); };
        this.paintMine(g); this.clientTick();
      }
      const ans=S.answers[g.round]||{};
      q("tm-live").innerHTML=g.players.concat(Object.keys(ans).filter(u=>!g.players.includes(u))).map(u=>`<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${arr(ans[u]).length} named</span><b class="pts">${(g.scores||{})[u]||0}</b></div>`).join("");
    },
    clientTick(){
      const g=S.game; if(!g||g.kind!==kind) return;
      if(g.phase==="results"){ const a=q("tm-auto"); if(a) a.textContent=`Next round starts automatically in ${Math.max(0,Math.ceil((g.nextAt-now())/1000))}s`; return; }
      if(g.phase!=="play") return;
      const inp=q("tm-in"), cnt=q("tm-count"); if(!inp) return;
      const t=now();
      if(t<g.startsAt){ inp.disabled=true; const s=Math.ceil((g.startsAt-t)/1000); if(cnt.textContent!==String(s)){ cnt.textContent=String(s); cnt.hidden=false; SFX.play("tick"); } }
      else if(t<=g.endsAt){ if(inp.disabled){ inp.disabled=false; inp.focus(); cnt.hidden=true; cnt.textContent=""; SFX.play("go"); } }
      else if(!inp.disabled||!cnt.dataset.over){ inp.disabled=true; cnt.dataset.over="1"; cnt.hidden=false; cnt.textContent="Time!"; }
    }
  };
}
ENG.thirty=timedEngine("thirty");
ENG.letters=timedEngine("letters");

/* ================= Name Chain · turn by turn ================= */
const CH={lastTurn:null,lastLen:0};
ENG.chain={
  async start(set){
    const order=shuffle(onlineUids()); let first;
    const th=THEMES[set.theme]||THEMES.all, ok=p=>!th.t||th.t(p);
    let cands=PLAYERS.slice(0,350).filter(ok); if(cands.length<20) cands=PLAYERS.filter(p=>p.tier<=1&&ok(p)); if(!cands.length) cands=PLAYERS.slice(0,350);
    let n=0; do{ first=pickOne(cands); n++; }while(n<200&&(!first.end||!PLAYERS.some(p=>p.tier<=1&&ok(p)&&p.starts.has(first.end)&&p.id!==first.id)));
    return {theme:set.theme||"all",kind:"chain",at:now(),order,turn:0,letter:first.end,chain:[{id:first.id,u:""}],used:{["p"+first.id]:1},out:{},secs:+set.secs,deadline:now()+3500+set.secs*1000,phase:"play"};
  },
  adv(g){ const n=g.order.length; let t=g.turn; for(let i=0;i<n;i++){ t=(t+1)%n; if(!(g.out||{})[g.order[t]]) break; } g.turn=t; },
  async hostAction(a){
    if(a.type!=="chain") return;
    const g=clone(S.game); if(g.phase!=="play"||g.order[g.turn]!==a.u) return;
    const p=PLAYERS[a.id]; g.used=g.used||{};
    if(!p||!p.end||!p.starts.has(g.letter)||g.used["p"+a.id]||!fitsTheme(themeOf(g),a.id)) return;
    g.chain=arr(g.chain); g.chain.push({id:a.id,u:a.u}); g.used["p"+a.id]=1; g.letter=p.end; g.lastOut=null;
    this.adv(g); g.deadline=now()+g.secs*1000; await setGame(g);
  },
  async hostTick(){
    const g0=S.game; if(g0.phase!=="play"||now()<=g0.deadline) return;
    const g=clone(g0); g.out=g.out||{}; const cur=g.order[g.turn]; g.out[cur]=1; g.outOrder=[...arr(g.outOrder),cur];
    const used=g.used||{};
    g.lastOut={u:cur,ex:PLAYERS.filter(p=>p.tier<=1&&p.starts.has(g.letter)&&!used["p"+p.id]&&fitsTheme(themeOf(g),p.id)).slice(0,3).map(p=>p.base)};
    const alive=g.order.filter(u=>!g.out[u]);
    if((g.order.length>1&&alive.length<=1)||!alive.length){
      g.phase="over"; g.winner=g.order.length>1?(alive[0]||""):""; await setGame(g);
      if(g.winner){ await award([g.winner],2,true); sys(`🏆 ${pname(g.winner)} wins Name Chain! The chain reached ${arr(g.chain).length-1} names.`); }
      else sys(`⛓️ Chain over at ${arr(g.chain).length-1} names`);
      return;
    }
    this.adv(g); g.deadline=now()+g.secs*1000+1500; await setGame(g);
    sys(`⏱ ${pname(cur)} ran out of time and is out`);
  },
  onChange(old,g){
    if(g.phase!=="play") { if(old&&old.phase==="play"&&g.winner===S.uid){ SFX.play("win"); confetti(); } return; }
    const len=arr(g.chain).length;
    if(old&&len>arr(old.chain).length) SFX.play("ok");
    if(old&&g.lastOut&&(!old.lastOut||old.lastOut.u!==g.lastOut.u)) SFX.play("bad");
    const my=g.order[g.turn]===S.uid;
    if(my&&(CH.lastTurn!==g.deadline)){ CH.lastTurn=g.deadline; SFX.play("turn"); CH.pending=false; }
  },
  render(st){
    const g=S.game, chain=arr(g.chain), out=g.out||{}, used=g.used||{};
    const seats=`<div class="seats">${g.order.map((u,i)=>`<span class="seat${i===g.turn&&g.phase==="play"?" on":""}${out[u]?" out":""}">${E(pav(u))} ${E(pname(u))}</span>`).join("")}</div>`;
    const hist=`<div class="history">${chain.slice().reverse().map(x=>{ const b=E(PLAYERS[x.id].base); return `<div><span>${b.slice(0,-1)}<mark>${b.slice(-1)}</mark></span><span>${E(pname(x.u))}</span></div>`; }).join("")}</div>`;
    if(g.phase==="over"){
      skel(st,"ch-over-"+g.at,`<h3 class="view-title" style="font-size:34px">${g.winner?E(pname(g.winner))+" wins":"Chain over"}</h3><p class="note" style="margin:0">The chain reached ${chain.length-1} names.</p>${seats}<div id="ch-end"></div>${hist}`)&&(q("ch-end").innerHTML=endButtons(),bindEnd(st));
      return;
    }
    const my=g.order[g.turn]===S.uid, inGame=g.order.includes(S.uid);
    if(skel(st,"ch-play-"+g.at,`<div id="ch-seats"></div>
        <div class="prompt"><span class="who" id="ch-who"></span><div class="chainletter"><span class="big" id="ch-letter"></span><span class="cat" id="ch-cat"></span></div><span class="note" style="color:inherit;opacity:.85">${themeTag(g).replace(" · ","Theme: ")}</span></div>
        <div id="ch-clock"></div>
        ${inGame?`<form class="answer" id="ch-form"><input id="ch-in" autocomplete="off" spellcheck="false" placeholder="Name a player…" aria-label="Player name"><button class="btn primary">Enter</button></form>`:`<div class="ol-note">You're watching this game. You'll play in the next one.</div>`}
        <div class="feedback" id="ch-fb" aria-live="polite"></div><div id="ch-hist"></div>`)){
      if(q("ch-form")) q("ch-form").onsubmit=e=>{ e.preventDefault(); const v=q("ch-in").value; q("ch-in").value=""; if(v.trim()) this.submit(v); };
    }
    q("ch-seats").innerHTML=seats;
    q("ch-letter").textContent=g.letter.toUpperCase();
    q("ch-cat").textContent=`Starts with ${g.letter.toUpperCase()}`;
    q("ch-who").textContent=my?"Your turn!":`${pname(g.order[g.turn])}'s turn`;
    const ck=q("ch-clock"); if(ck.dataset.d!==String(g.deadline)){ ck.dataset.d=String(g.deadline); ck.innerHTML=clockHTML("ch-c",g.deadline,g.secs,my); }
    if(q("ch-in")){ const was=q("ch-in").disabled; q("ch-in").disabled=!my||CH.pending; q("ch-in").placeholder=my?`A player starting with ${g.letter.toUpperCase()}…`:"Wait for your turn…"; if(was&&my&&!CH.pending) q("ch-in").focus(); }
    const fb=q("ch-fb"); if(g.lastOut&&fb.dataset.o!==g.lastOut.u+g.deadline){ fb.dataset.o=g.lastOut.u+g.deadline; fb.className="feedback err"; fb.textContent=`${pname(g.lastOut.u)} ran out of time.`+(arr(g.lastOut.ex).length?` Could have said: ${arr(g.lastOut.ex).join(", ")}.`:""); }
    q("ch-hist").innerHTML=hist;
  },
  submit(v){
    const g=S.game, used=g.used||{}, L=g.letter, fb=q("ch-fb");
    if(g.order[g.turn]!==S.uid) return;
    const th=themeOf(g); const r=resolve(v,p=>p.starts.has(L)&&!used["p"+p.id]&&!!p.end&&(!th.t||th.t(p)));
    if(!r){ fb.className="feedback err"; fb.textContent=`No player called “${v}” in the database.`; SFX.play("bad"); return; }
    if(used["p"+r.p.id]){ fb.className="feedback err"; fb.textContent=`${r.p.base} has already been named.`; SFX.play("bad"); return; }
    if(!r.ok){ fb.className="feedback err"; fb.textContent=r.p.starts.has(L)?`${r.p.base} doesn't fit the theme (${th.l}).`:`${r.p.base} doesn't start with ${L.toUpperCase()}.`; SFX.play("bad"); return; }
    CH.pending=true; q("ch-in").disabled=true; fb.className="feedback ok"; fb.textContent=`✓ ${r.p.base}`; track("chain");
    act("chain",{id:r.p.id});
  }
};

/* ================= Link Up · online card game ================= */
const topColor=g=>g.top.kind==="wild"?g.top.chosen:g.top.color;
const canAction=(g,cd)=>cd.kind==="wild"||cd.color===topColor(g)||g.top.kind===cd.kind;
const catBlock=(g,cd)=>{ if(g.need&&cd.color!==g.need) return `After the Wild, play a ${COLOR_NAMES[g.need]} card.`; if(g.anchor&&g.anchor.kind==="nation"&&cd.kind==="nation") return "Two nations can't be linked."; return null; };
const linkOK=(g,cd,p)=>(!g.anchor||cardCond(g.anchor).test(p))&&cardCond(cd).test(p)&&!((g.used||{})["p"+p.id]);
const LU={sel:null,pending:false,handKey:"",turnKey:""};
function luLog(g,t){ g.log=[t,...arr(g.log)].slice(0,25); }
function luHand(c,id){ if(id.startsWith("cpu")) return c.cpu[id]||(c.cpu[id]=[]); return c.hands[id]||(c.hands[id]=[]); }
async function luSecrets(){
  if(!Host.cache){
    const s=await S.net.get(`secrets/${S.code}`)||{}, h=await S.net.get(`hands/${S.code}`)||{};
    const cpu={}; Object.entries(s.cpu||{}).forEach(([k,v])=>cpu[k]=arr(v));
    const hands={}; Object.entries(h).forEach(([k,v])=>hands[k]=arr(v));
    Host.cache={deck:arr(s.deck),discard:arr(s.discard),cpu,hands};
  }
  return Host.cache;
}
async function luSave(c){
  await S.net.set(`secrets/${S.code}`,{deck:c.deck,discard:c.discard,cpu:c.cpu});
  const upd={}; Object.entries(c.hands).forEach(([k,v])=>upd[k]=v.length?v:null);
  await S.net.update(`hands/${S.code}`,upd);
}
function luDraw(c,g,id,n){
  for(let k=0;k<n;k++){
    if(!c.deck.length&&c.discard.length>1){ const keep=c.discard.pop(); c.deck=shuffle(c.discard.map(x=>{ delete x.chosen; return x; })); c.discard=[keep]; }
    if(c.deck.length) luHand(c,id).push(c.deck.shift());
  }
  g.deckCount=c.deck.length; g.counts=g.counts||{}; g.counts[id]=luHand(c,id).length;
}
function luTimers(g){
  const seat=g.seats[g.turn]; g.cpuAt=0; g.deadline=0;
  if(seat.cpu) g.cpuAt=now()+1400;
  else if(g.secs) g.deadline=now()+g.secs*1000;
  else if(!(S.players[seat.id]&&S.players[seat.id].online)) g.deadline=now()+10000;
}
function luPlay(c,g,id,cd,p,chosen){
  const seat=g.seats.find(s=>s.id===id), hand=luHand(c,id);
  hand.splice(hand.findIndex(x=>x.uid===cd.uid),1); c.discard.push(cd);
  let skip=false;
  if(cd.kind==="wild"){ cd.chosen=COLOR_NAMES[chosen]?chosen:"club"; g.anchor=null; g.need=cd.chosen; luLog(g,`${seat.name} played a Wild and chose ${COLOR_NAMES[cd.chosen]}`); }
  else if(cd.kind==="skip"){ skip=true; luLog(g,`${seat.name} played Skip`); }
  else if(cd.kind==="plus2"){ skip=true; const nx=g.seats[(g.turn+1)%g.seats.length]; luDraw(c,g,nx.id,2); luLog(g,`${seat.name} played +2 · ${nx.name} draws 2`); }
  else { const prev=g.anchor; g.anchor=cd; g.need=null; g.used=g.used||{}; g.used["p"+p.id]=1; luLog(g,`${seat.name} played ${cardName(cd)} with ${p.base}${prev?` (${cardName(prev)} → ${cardName(cd)})`:""}`); }
  g.top=cd; g.counts[id]=hand.length;
  if(!hand.length){ g.phase="over"; g.winner=id; luLog(g,`🏆 ${seat.name} wins!`); return; }
  if(hand.length===1) luLog(g,`${seat.name} is down to the last card!`);
  g.turn=(g.turn+1+(skip?1:0))%g.seats.length; luTimers(g);
}
async function luCommit(c,g){
  await luSave(c); await setGame(g);
  if(g.phase==="over"){ const w=g.seats.find(s=>s.id===g.winner); if(w&&!w.cpu){ await award([w.id],3,true); } sys(`🏆 ${w?w.name:"Someone"} wins Link Up!`); }
}
ENG.linkup={
  async start(set){
    const humans=onlineUids(), seats=humans.map(u=>({id:u,name:S.players[u].name,av:S.players[u].av,cpu:false}));
    for(let i=1;i<=+set.cpus;i++) seats.push({id:"cpu"+i,name:"CPU "+i,av:"🤖",cpu:true});
    const deck=buildDeck().map(x=>clone(x)); const c={deck,discard:[],cpu:{},hands:{}}, counts={};
    seats.forEach(s=>{ const h=c.deck.splice(0,+set.hand); if(s.cpu) c.cpu[s.id]=h; else c.hands[s.id]=h; counts[s.id]=h.length; });
    let top; do{ top=c.deck.shift(); if(isAction(top)) c.deck.push(top); }while(isAction(top));
    c.discard.push(top);
    Host.cache=c; await S.net.remove(`hands/${S.code}`); await luSave(c);
    const g={kind:"linkup",at:now(),seats:shuffle(seats),turn:0,top,anchor:top,need:null,used:{},log:[`Kick-off card: ${cardName(top)}`],counts,deckCount:c.deck.length,secs:+set.secs,level:set.level,phase:"play"};
    luTimers(g); return clone(g);
  },
  async hostAction(a){
    const g=clone(S.game); if(g.phase!=="play") return;
    const seat=g.seats[g.turn]; if(seat.id!==a.u) return;
    const c=await luSecrets();
    if(a.type==="draw"){ luDraw(c,g,seat.id,1); luLog(g,`${seat.name} drew a card`); g.turn=(g.turn+1)%g.seats.length; luTimers(g); return luCommit(c,g); }
    if(a.type!=="play") return;
    const cd=luHand(c,seat.id).find(x=>x.uid===a.card); if(!cd) return;
    if(isAction(cd)){ if(!canAction(g,cd)) return; luPlay(c,g,seat.id,cd,null,a.chosen); }
    else { const p=PLAYERS[a.pid]; if(!p||catBlock(g,cd)||!linkOK(g,cd,p)) return; luPlay(c,g,seat.id,cd,p); }
    return luCommit(c,g);
  },
  async hostTick(){
    const g0=S.game; if(g0.phase!=="play") return;
    const seat=g0.seats[g0.turn];
    if(seat.cpu){ if(now()>=g0.cpuAt) await this.cpu(); return; }
    const off=!(S.players[seat.id]&&S.players[seat.id].online);
    if(off&&!g0.deadline){ const g=clone(g0); g.deadline=now()+10000; await setGame(g); return; }
    if(g0.deadline&&now()>g0.deadline){ const g=clone(g0), c=await luSecrets(); luDraw(c,g,seat.id,1); luLog(g,`⏱ ${seat.name} ran out of time and drew a card`); g.turn=(g.turn+1)%g.seats.length; luTimers(g); await luCommit(c,g); }
  },
  async cpu(){
    const g=clone(S.game), c=await luSecrets(), seat=g.seats[g.turn], hand=luHand(c,seat.id), lv=LEVELS[g.level]||LEVELS.normal;
    const opts=[];
    for(const cd of hand){
      if(isAction(cd)){ if(cd.kind!=="wild"&&canAction(g,cd)) opts.push({cd,w:2}); continue; }
      if(catBlock(g,cd)||Math.random()<lv.miss*3) continue;
      const cands=PLAYERS.filter(p=>p.tier<=lv.tier&&linkOK(g,cd,p));
      if(cands.length) opts.push({cd,p:pickOne(cands.slice(0,12)),w:3});
    }
    if(!opts.length){
      const wild=hand.find(x=>x.kind==="wild");
      if(wild&&Math.random()<.85){ const n={}; hand.forEach(x=>{ if(!isAction(x)) n[x.color]=(n[x.color]||0)+1; }); luPlay(c,g,seat.id,wild,null,Object.keys(n).sort((a,b)=>n[b]-n[a])[0]||"club"); }
      else { luDraw(c,g,seat.id,1); luLog(g,`${seat.name} drew a card`); g.turn=(g.turn+1)%g.seats.length; luTimers(g); }
    } else { opts.sort((a,b)=>b.w-a.w+(Math.random()-.5)); const o=opts[0]; luPlay(c,g,seat.id,o.cd,o.p||null); }
    await luCommit(c,g);
  },
  onChange(old,g){
    if(g.phase==="over"){ if(old&&old.phase==="play"){ if(g.winner===S.uid){ SFX.play("win"); confetti(); } else SFX.play("bad"); } return; }
    const k=g.turn+"|"+arr(g.log).length;
    if(LU.turnKey!==k){ LU.turnKey=k; LU.pending=false; LU.sel=null;
      if(g.seats[g.turn].id===S.uid){ SFX.play("turn"); } else if(old) SFX.play("draw"); }
  },
  render(st){
    const g=S.game, seat=g.seats[g.turn], my=seat.id===S.uid&&g.phase==="play", inGame=g.seats.some(s=>s.id===S.uid);
    if(skel(st,"lu-"+g.at,`<div class="opp" id="lu-seats"></div>
        <div class="table"><div class="pile"><div id="lu-top"></div><button class="card back" id="lu-deck" aria-label="Draw a card"><span class="t">Deck</span><span class="n" id="lu-deckn">Draw</span><span class="f"></span></button></div>
          <div style="display:flex;flex-direction:column;gap:8px;min-width:0"><div class="prompt" style="padding:12px 14px"><span class="who" id="lu-who"></span><span id="lu-ask" style="font-size:16px"></span></div><div id="lu-clock"></div></div></div>
        <form class="answer" id="lu-form" hidden><input id="lu-in" autocomplete="off" spellcheck="false" placeholder="Name the linking player…" aria-label="Linking player"><button class="btn primary">Play</button><button class="btn ghost" type="button" id="lu-cancel">Cancel</button></form>
        <div class="colorpick" id="lu-colors" hidden></div>
        <div class="feedback" id="lu-fb" aria-live="polite"></div>
        <div id="lu-over"></div>
        ${inGame?`<div class="section-label"><span>Your hand</span><span id="lu-hc"></span></div><div class="hand" id="lu-hand"></div>`:`<div class="ol-note">You're watching this game. You'll get cards in the next one.</div>`}
        <div class="section-label"><span>Match log</span></div><div class="log" id="lu-log"></div>`)){
      q("lu-deck").onclick=()=>{ if(!this.myTurn()||LU.pending) return; LU.pending=true; act("draw"); SFX.play("draw"); };
      q("lu-cancel").onclick=()=>{ LU.sel=null; q("lu-form").hidden=true; LU.handKey=""; refresh(); };
      q("lu-form").onsubmit=e=>{ e.preventDefault(); this.submit(q("lu-in").value); };
      LU.handKey=""; LU.turnKey=g.turn+"|"+arr(g.log).length;
    }
    q("lu-seats").innerHTML=g.seats.map((s,i)=>`<span class="seat${i===g.turn&&g.phase==="play"?" on":""}">${E(s.av)} ${E(s.name)}${s.id===S.uid?" (you)":""}<b>${(g.counts||{})[s.id]||0}</b>${!s.cpu&&!(S.players[s.id]&&S.players[s.id].online)?" 💤":""}</span>`).join("");
    q("lu-top").innerHTML=cardHTML(g.top,false);
    q("lu-deckn").textContent=`Draw (${g.deckCount||0})`;
    q("lu-who").textContent=g.phase!=="play"?"Game over":my?"Your turn":`${seat.name}${seat.cpu?" is thinking…":"'s turn"}`;
    q("lu-ask").innerHTML=g.need?`Wild: play any <b>${COLOR_NAMES[g.need]}</b> card and name a player who fits it.`:`On the table: <b>${E(cardName(g.anchor||g.top))}</b>${g.top.kind!=="wild"&&g.anchor&&g.top.uid!==g.anchor.uid?` (${E(cardName(g.top))} on top, colour ${COLOR_NAMES[topColor(g)]})`:""}. Pick a card and name a player who links them.`;
    const ck=q("lu-clock"); const dk=String(g.deadline||0); if(ck.dataset.d!==dk){ ck.dataset.d=dk; ck.innerHTML=g.deadline?clockHTML("lu-c",g.deadline,g.secs||10,my):""; }
    q("lu-log").innerHTML=arr(g.log).map(t=>`<div>${E(t)}</div>`).join("");
    if(q("lu-hand")){
      const hk=JSON.stringify(S.hand)+"|"+(LU.sel||"")+"|"+my+"|"+(g.top&&g.top.uid)+"|"+g.need;
      if(hk!==LU.handKey){ LU.handKey=hk;
        q("lu-hc").textContent=S.hand.length+" cards";
        q("lu-hand").innerHTML=S.hand.map(cd=>{ const ok=my&&(isAction(cd)?canAction(g,cd):!catBlock(g,cd)); return cardHTML(cd,true,ok?"":" dim"); }).join("");
        q("lu-hand").querySelectorAll("button.card").forEach(b=>{ b.setAttribute("aria-pressed",String(LU.sel===+b.dataset.uid)); b.onclick=()=>this.select(+b.dataset.uid); });
      }
    }
    const ov=q("lu-over");
    if(g.phase==="over"&&!ov.dataset.done){ ov.dataset.done="1"; const w=g.seats.find(s=>s.id===g.winner); ov.innerHTML=`<div class="panel"><h3 class="view-title" style="font-size:34px">${E(w?(w.id===S.uid?"You win!":w.name+" wins"):"Game over")}</h3><p class="note" style="margin:0">${Object.keys(g.used||{}).length} players named this game.</p>${endButtons()}</div>`; bindEnd(ov); q("lu-form").hidden=true; q("lu-colors").hidden=true; }
  },
  myTurn(){ const g=S.game; return g&&g.phase==="play"&&g.seats[g.turn].id===S.uid; },
  select(uid){
    const g=S.game, fb=q("lu-fb");
    if(!this.myTurn()){ fb.className="feedback err"; fb.textContent="Wait for your turn."; return; }
    if(LU.pending) return;
    const cd=S.hand.find(x=>x.uid===uid); if(!cd) return; fb.textContent="";
    if(isAction(cd)){
      if(!canAction(g,cd)){ fb.className="feedback err"; fb.textContent=`${cardName(cd)} needs a ${COLOR_NAMES[topColor(g)]||"matching"} card on top.`; return; }
      if(cd.kind==="wild"){ LU.sel=uid; LU.handKey=""; refresh(); const box=q("lu-colors"); box.hidden=false; q("lu-form").hidden=true;
        box.innerHTML=Object.keys(COLOR_NAMES).map(c=>`<button type="button" style="--cc:${COLORS[c]}" data-c="${c}">${COLOR_NAMES[c]}</button>`).join("");
        box.querySelectorAll("button").forEach(b=>b.onclick=()=>{ box.hidden=true; LU.pending=true; act("play",{card:uid,chosen:b.dataset.c}); }); return; }
      LU.pending=true; act("play",{card:uid}); return;
    }
    const why=catBlock(g,cd); if(why){ fb.className="feedback err"; fb.textContent=why; return; }
    LU.sel=uid; LU.handKey=""; refresh(); q("lu-colors").hidden=true; q("lu-form").hidden=false;
    q("lu-in").placeholder=g.anchor?`Who links ${cardName(g.anchor)} and ${cardName(cd)}?`:`Name a player who fits ${cardName(cd)}`; q("lu-in").value=""; q("lu-in").focus();
  },
  submit(v){
    const g=S.game, cd=S.hand.find(x=>x.uid===LU.sel), fb=q("lu-fb"); if(!cd||!v.trim()||!this.myTurn()) return;
    const r=resolve(v,p=>linkOK(g,cd,p));
    if(!r){ fb.className="feedback err"; fb.textContent=`No player called “${v}” in the database.`; SFX.play("bad"); return; }
    if((g.used||{})["p"+r.p.id]){ fb.className="feedback err"; fb.textContent=`${r.p.base} has already been used this game.`; SFX.play("bad"); return; }
    if(!r.ok){ const fails=[g.anchor?cardCond(g.anchor):null,cardCond(cd)].filter(c=>c&&!c.test(r.p)).map(c=>c.neg); fb.className="feedback err"; fb.textContent=`${r.p.base} ${fails.join(" and ")}.`; SFX.play("bad"); return; }
    LU.pending=true; q("lu-form").hidden=true; q("lu-in").value=""; fb.className="feedback ok"; fb.textContent=`✓ ${r.p.base} links them.`; SFX.play("ok");
    act("play",{card:cd.uid,pid:r.p.id});
  }
};

/* ================= Guess the Player · duel on one device ================= */
const Duel={st:null,
  open(){
    const main=q("ol-main"); S.view="duel";
    const cfg=ls.get("arc-duel",{n:2,level:"0"});
    main.innerHTML=`<h2 class="view-title">Guess the Player Duel</h2>
      <p class="lede">Two to four players, one phone or computer. Take turns guessing the same secret footballer. Everyone sees every guess, so use the others' clues. Whoever names the secret player wins.</p>
      <div class="panel" id="du-setup"></div>`;
    const s=q("du-setup"), names=document.createElement("div");
    const draw=()=>{ names.innerHTML=""; names.appendChild(nameInputs(cfg.n,"dn",ls.get("arc-names",[]))); };
    s.appendChild(field("Players",seg("du-n",[[2,"2"],[3,"3"],[4,"4"]],cfg.n,v=>{ cfg.n=v; draw(); })));
    s.appendChild(names); draw();
    s.appendChild(field("Secret player from",seg("du-l",[["0","Stars"],["1","Well known"],["2","Deep cuts"]],cfg.level,v=>cfg.level=v)));
    const go=document.createElement("button"); go.className="btn primary go"; go.textContent="Start duel";
    go.onclick=()=>{ ls.set("arc-duel",cfg); const ns=readNames("dn",cfg.n); ls.set("arc-names",ns); this.start(ns,+cfg.level); };
    s.appendChild(go);
  },
  start(names,lv){
    const pool=CC.PLAYERS.filter(p=>p.tier<=lv&&p.clubs.size>=2), secret=pickOne(pool);
    this.st={names,secret,ctx:CC.rankFor(secret),turn:0,guesses:[],over:false,winner:null};
    const main=q("ol-main");
    main.innerHTML=`<h2 class="view-title">Guess the Player Duel</h2>
      <div class="seats" id="du-seats"></div>
      <div class="prompt"><span class="who">Pass the phone</span><span class="cat" id="du-who"></span></div>
      <div class="search"><input id="du-in" type="text" autocomplete="off" spellcheck="false" placeholder="Type a player's name…" aria-label="Guess a player"><div class="suggest" id="du-sug" hidden></div></div>
      <div class="actions"><button class="btn" id="du-hint">Closer player (uses your turn)</button><button class="btn ghost" id="du-reveal">Reveal answer</button></div>
      <div class="feedback" id="du-fb" aria-live="polite"></div>
      <div id="du-over"></div>
      <div class="section-label"><span>All guesses, closest first</span></div><div class="list" id="du-list"></div>`;
    ccSearch(q("du-in"),q("du-sug"),p=>this.guess(p),p=>this.st.guesses.some(x=>x.id===p.id));
    q("du-hint").onclick=()=>{ const st=this.st; if(st.over||st.guesses.some(x=>x.hint&&x.by===st.turn)) return; const best=st.guesses.length?Math.min(...st.guesses.map(x=>st.ctx.ranks[x.id])):CC.N+1;
      const p=closerPick(st.ctx,best,x=>st.guesses.some(y=>y.id===x.id)); if(!p) return; this.guess(p,true); };
    q("du-reveal").onclick=()=>{ this.st.over=true; this.paint(); };
    this.paint(); q("du-in").focus();
  },
  guess(p,hint){
    const st=this.st; if(st.over) return;
    if(st.guesses.some(x=>x.id===p.id)){ q("du-fb").className="feedback err"; q("du-fb").textContent=`${p.name} has already been guessed.`; return; }
    st.guesses.push({id:p.id,by:st.turn,hint:!!hint});
    const r=st.ctx.ranks[p.id];
    if(p.id===st.secret.id){ st.over=true; st.winner=st.turn; SFX.play("win"); confetti(); }
    else { SFX.play(r<=50?"ok":"draw"); q("du-fb").className="feedback"; q("du-fb").textContent=`${hint?"Hint: ":""}${p.name} is #${CC.fmt(r)}.`; st.turn=(st.turn+1)%st.names.length; }
    this.paint(); q("du-in").focus();
  },
  paint(){
    const st=this.st, best=i=>{ const r=st.guesses.filter(x=>x.by===i).map(x=>st.ctx.ranks[x.id]); return r.length?Math.min(...r):null; };
    q("du-seats").innerHTML=st.names.map((n,i)=>`<span class="seat${i===st.turn&&!st.over?" on":""}">${E(n)}${best(i)?` · #${CC.fmt(best(i))}`:""}</span>`).join("");
    q("du-who").textContent=st.over?(st.winner!=null?`${st.names[st.winner]} wins!`:"Answer revealed"):`${st.names[st.turn]}, your guess`;
    q("du-in").disabled=st.over; { const used=st.guesses.some(x=>x.hint&&x.by===st.turn); q("du-hint").disabled=st.over||used; q("du-hint").textContent=used?"Hint used (1 per game)":"Closer player (uses your turn)"; }
    const sorted=[...st.guesses].sort((a,b)=>st.ctx.ranks[a.id]-st.ctx.ranks[b.id]);
    q("du-list").innerHTML=sorted.map(x=>{ const p=CC.PLAYERS[x.id]; return ccRow(p,st.secret,st.ctx.ranks[x.id],`${p.name} · ${st.names[x.by]}${x.hint?" (hint)":""}`); }).join("");
    if(st.over&&!q("du-over").innerHTML){ q("du-over").innerHTML=revealCard(st.secret)+`<div class="actions" style="margin-top:12px"><button class="btn primary" id="du-again">Play again</button><button class="btn ghost" id="du-new">Change players</button></div>`;
      q("du-again").onclick=()=>this.start(st.names,+(ls.get("arc-duel",{level:"0"}).level)); q("du-new").onclick=()=>this.open(); }
  }
};


/* ================= Settings: theme, text size, sound, vibration, install ================= */
const UI=Object.assign({theme:"system",size:"1",vibrate:true},ls.get("arc-ui",{}));
function applyUI(){
  const r=document.documentElement;
  if(UI.theme==="system") r.removeAttribute("data-theme"); else r.setAttribute("data-theme",UI.theme);
  document.body.style.zoom=UI.size==="1"?"":UI.size;
  const dark=UI.theme==="dark"||(UI.theme==="system"&&window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches);
  const tc=document.querySelector('meta[name="theme-color"]'); if(tc) tc.content=dark?"#0b1510":"#14603c";
}
let installEvt=null;
window.addEventListener("beforeinstallprompt",e=>{ e.preventDefault(); installEvt=e; paintInstall(); });
const standalone=()=>(window.matchMedia&&matchMedia("(display-mode: standalone)").matches)||navigator.standalone===true;
const isIOS=()=>/iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
function headerButtons(){
  const h=q("hdr-icons"); if(!h||h.dataset.ready) return; h.dataset.ready="1";
  h.innerHTML=`<a class="icon-btn" href="#friends" style="display:inline-flex;align-items:center;gap:4px;text-decoration:none;position:relative" aria-label="Friends">👥<span class="lbl"> Friends</span><b class="fr-badge" hidden></b></a><button class="icon-btn" id="hdr-set" aria-label="Settings">⚙<span class="lbl"> Settings</span></button>`;
  q("hdr-set").onclick=openSettings;
}
function dialog(id,title,body){
  const old=q(id); if(old) old.remove();
  const o=document.createElement("div"); o.className="overlay"; o.id=id;
  o.innerHTML=`<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="${id}-t"><button class="btn ghost close" data-x>Close</button><h3 id="${id}-t">${title}</h3>${body}</div>`;
  document.body.appendChild(o);
  o.addEventListener("click",e=>{ if(e.target===o||e.target.hasAttribute("data-x")) o.remove(); });
  return o;
}
function openSettings(){
  const seg=(k,opts,cur)=>`<div class="seg" data-set="${k}">${opts.map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${String(cur)===String(v)}">${l}</button>`).join("")}</div>`;
  const o=dialog("set-dlg","Settings",`
    <div class="field"><span>Theme</span>${seg("theme",[["system","Auto"],["light","Light"],["dark","Dark"]],UI.theme)}</div>
    <div class="field"><span>Text size</span>${seg("size",[["1","Normal"],["1.12","Large"],["1.25","Extra large"]],UI.size)}</div>
    <div class="field"><span>Sound effects</span>${seg("sound",[["on","On"],["off","Off"]],SFX.muted?"off":"on")}</div>
    <div class="field"><span>Vibration</span>${seg("vibrate",[["true","On"],["false","Off"]],String(UI.vibrate))}</div>
    ${window.ECO?`<div class="field"><span>Eco mode</span>${seg("eco",[["auto","Auto"],["on","On"],["off","Off"]],ECO.mode)}<p class="eco-note" id="set-eco-note"></p></div>`:""}
    ${PEN.lookHTML()}
    ${window.I18N?`<div class="field"><span>Language</span><div class="seg notranslate" data-set="lang">${Object.entries(I18N.LANGS).map(([v,l])=>`<button type="button" data-v="${v}" lang="${v}" aria-pressed="${I18N.lang===v}">${l}</button>`).join("")}</div></div>`:""}
    <div class="field" id="set-push"></div>
    <div class="field" id="set-install"></div>`);
  o.querySelectorAll("[data-set]").forEach(g=>g.querySelectorAll("button").forEach(b=>b.onclick=()=>{
    g.querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true");
    const k=g.dataset.set, v=b.dataset.v;
    if(k==="lang"){ I18N.set(v); return; }
    if(k==="eco"){ ECO.set(v); paintEco(); return; }
    if(k==="sound"){ if((v==="off")!==SFX.muted) SFX.toggle(); paintMute(); SFX.play("ok"); return; }
    UI[k]=k==="vibrate"?v==="true":v; ls.set("arc-ui",UI); applyUI(); if(k==="vibrate") haptic("ok");
  }));
  PEN.lookBind(o); paintInstall(); paintPushSetting(); paintEco();
}
function paintEco(){
  const n=q("set-eco-note"); if(!n||!window.ECO) return;
  const why={battery:"Low battery",saver:"Battery or data saver is on",device:"Saving power on this phone",on:"Always on",off:""}[ECO.why]||"";
  n.textContent=ECO.active?`🍃 Eco mode is on${why?" · "+why:""}. No background animations, blur or confetti, so the battery lasts longer and the phone stays cool.`
    :"Turns on by itself when the battery is low. Choose On to always save battery and keep the phone cool.";
}
window.addEventListener("arc-eco",paintEco);
function paintInstall(){
  const w=q("set-install"); if(!w) return;
  if(standalone()){ w.innerHTML=`<span>App</span><p class="note" style="margin:0">Installed. You're using the app ✓</p>`; return; }
  if(installEvt){ w.innerHTML=`<span>App</span><button class="btn primary" id="set-inst">📲 Install Matchday Arcade</button>`;
    q("set-inst").onclick=async()=>{ installEvt.prompt(); await installEvt.userChoice.catch(()=>null); installEvt=null; paintInstall(); }; return; }
  w.innerHTML=`<span>Install as an app</span><p class="note" style="margin:0">${isIOS()?"In Safari, tap the Share button, then <b>Add to Home Screen</b>.":"Open your browser menu (⋮) and choose <b>Install app</b> or <b>Add to Home screen</b>."} It opens full screen like a normal app, and the same-device games work offline.</p>`;
}
function paintMute(){ const m=q("ol-mute"); if(m) m.innerHTML=SFX.muted?`🔇<span class="lbl"> Sound off</span>`:`🔊<span class="lbl"> Sound on</span>`; }

/* ================= Haptics & turn alerts ================= */
const HAPT={ok:[18],bad:[40,50,40],turn:[120,60,120],win:[60,40,60,40,160],go:[30],draw:[12]};
function haptic(t){ if(!UI.vibrate||(navigator.userActivation&&!navigator.userActivation.hasBeenActive)) return; const p=HAPT[t]; if(p) try{ navigator.vibrate&&navigator.vibrate(p); }catch(e){} }
const baseTitle=document.title; let titleIv=null;
function flashTitle(text){
  if(!document.hidden) return;
  notify(text); clearInterval(titleIv); let on=false;
  titleIv=setInterval(()=>{ document.title=(on=!on)?text:baseTitle; },900);
}
document.addEventListener("visibilitychange",()=>{ if(!document.hidden&&titleIv){ clearInterval(titleIv); titleIv=null; document.title=baseTitle; } });

/* ================= Rejoin banner ================= */
function lastRoom(){ const r=ls.get("arc-last-room",null); if(!r||typeof r!=="object"||!r.code) return null; if(Date.now()-r.at>12*3600e3) return null; return r; }
function rejoinHTML(){ const r=lastRoom(); if(!r) return ""; const here=S.code===r.code;
  return `<div class="rejoin" id="ol-rejoin"><span>${here?"You're still in room":"You were in room"}</span><b>${E(r.code)}</b><button class="btn" data-rejoin="${E(r.code)}">${here?"Back to room":"Rejoin"}</button><button class="btn ghost" data-rjx aria-label="Dismiss">✕</button></div>`; }
function bindRejoin(root){
  root.querySelectorAll("[data-rejoin]").forEach(b=>b.onclick=()=>{ location.hash="join-"+b.dataset.rejoin; });
  root.querySelectorAll("[data-rjx]").forEach(b=>b.onclick=()=>{ ls.set("arc-last-room",null); const el=b.closest(".rejoin"); if(el) el.remove(); const hub=q("rejoin"); if(hub) hub.hidden=true; });
}
function paintRejoin(){
  const el=q("rejoin"); if(!el) return; const html=rejoinHTML();
  if(!html||location.hash.length>1){ el.hidden=true; return; }
  el.outerHTML=html.replace('class="rejoin" id="ol-rejoin"','class="rejoin" id="rejoin"'); bindRejoin(document);
}

/* ================= Invite: share sheet + QR code ================= */
async function openInvite(){
  const link=location.origin+location.pathname+"#join-"+S.code;
  const canShare=!!navigator.share;
  const o=dialog("inv-dlg","Invite friends",`
    <div class="inv-code" aria-label="Room code">${E(S.code)}</div>
    <div class="inv-qr" id="inv-qr"><span class="note">Loading QR code…</span></div>
    <p class="note" style="margin:0;text-align:center">Friends next to you can scan it with their phone camera.</p>
    <div class="actions" style="justify-content:center">${canShare?`<button class="btn primary" id="inv-share">Share…</button>`:""}<button class="btn${canShare?"":" primary"}" id="inv-copy">Copy link</button></div>
    <input class="inv-link" id="inv-link" readonly value="${E(link)}" aria-label="Invite link">
    ${SO.on?`<div class="section-label"><span>Invite friends</span></div><div class="ol-board" id="inv-friends"></div>`:""}`);
  paintInviteFriends();
  const text=`Join my Matchday Arcade room ${S.code} ⚽`;
  if(q("inv-share")) q("inv-share").onclick=()=>navigator.share({title:"Matchday Arcade",text,url:link}).catch(()=>{});
  q("inv-copy").onclick=()=>{ const fb=()=>{ q("inv-link").select(); toast("Select the link and copy it"); };
    try{ navigator.clipboard.writeText(`${text}: ${link}`).then(()=>toast("Invite link copied"),fb); }catch(e){ fb(); } };
  try{
    if(!window.qrcode) await loadScript("https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js");
    const qr=qrcode(0,"M"); qr.addData(link); qr.make();
    if(q("inv-qr")) q("inv-qr").innerHTML=qr.createSvgTag({cellSize:5,margin:2,scalable:true});
  }catch(e){ if(q("inv-qr")) q("inv-qr").innerHTML=`<span class="note">The QR code needs an internet connection. Use the link instead.</span>`; }
}

/* ================= Live typing indicator ================= */
const TY={last:0,c:""};
function typing(c){ if(!S.code) return; const t=now(); if(t-TY.last<2000&&TY.c===c) return; TY.last=t; TY.c=c; S.net.set(R("typing/"+S.uid),{t,c}); }
function typingStop(){ if(!TY.last||!S.code) return; TY.last=0; S.net.remove(R("typing/"+S.uid)); }
document.addEventListener("input",e=>{ const id=e.target&&e.target.id; if(!S.code||S.view!=="room") return;
  if(id==="ol-chatin") typing("chat"); else if(["cc-in","ch-in","lu-in","tm-in","wa-in"].includes(id)) typing("game"); });
document.addEventListener("focusout",e=>{ const id=e.target&&e.target.id; if(["ol-chatin","cc-in","ch-in","lu-in","tm-in","wa-in"].includes(id)) typingStop(); });
function whoTyping(c){ const t=now(); return Object.entries(S.typing||{}).filter(([u,v])=>u!==S.uid&&v&&v.c===c&&t-v.t<5000&&S.players[u]).map(([u])=>u); }
function turnUid(){ const g=S.game; if(!g||g.phase!=="play") return null;
  if(g.kind==="chain"||(g.kind==="close"&&g.mode==="coop")) return arr(g.order)[g.turn];
  if(g.kind==="linkup") return g.seats[g.turn].id; return null; }
function paintTyping(){
  const el=q("ol-typing"); if(el){ const us=whoTyping("chat"); el.textContent=us.length?(us.length===1?`${pname(us[0])} is typing…`:`${us.length} people are typing…`):""; }
  const tu=turnUid(); const who=q("ch-who")||q("cq-who")||q("lu-who"); if(!who) return;
  let tag=q("ol-tt"); if(!tag||tag.previousElementSibling!==who){ if(tag) tag.remove(); tag=document.createElement("span"); tag.id="ol-tt"; tag.className="ol-tt"; who.after(tag); }
  const on=tu&&tu!==S.uid&&whoTyping("game").includes(tu); tag.textContent=on?"✍️ typing…":"";
}

/* ================= Spectator cheers ================= */
function participants(g){ if(!g) return []; if(g.seats) return g.seats.filter(s=>!s.cpu).map(s=>s.id); const o=arr(g.order); return o.length?o:arr(g.players); }
function paintCheer(st){
  const g=S.game; let bar=q("ol-cheer");
  const watching=g&&S.meta&&S.meta.status==="playing"&&g.phase!=="over"&&!participants(g).includes(S.uid);
  if(!watching){ if(bar) bar.remove(); return; }
  const ps=participants(g), key=ps.join(",");
  if(!bar||bar.parentNode!==st){ if(bar) bar.remove(); bar=document.createElement("div"); bar.id="ol-cheer"; bar.className="panel ol-cheer"; st.prepend(bar); bar.dataset.k=""; }
  if(bar.dataset.k===key) return; bar.dataset.k=key;
  bar.innerHTML=`<div class="section-label"><span>📣 You're watching · cheer someone on</span></div><div class="ol-cheerrow">${ps.map(u=>`<div class="ol-cheerp"><span class="nm">${E(pav(u))} ${E(pname(u))}</span><span>${["🔥","👏","⚽","😱"].map(e=>`<button type="button" data-u="${E(u)}" data-e="${e}" aria-label="Send ${e} to ${E(pname(u))}">${e}</button>`).join("")}</span></div>`).join("")}</div>`;
  bar.querySelectorAll("button").forEach(b=>b.onclick=()=>{ S.net.push(R("chat"),{u:S.uid,n:S.profile.name,a:S.profile.av,t:b.dataset.e,to:b.dataset.u,k:"c",ts:now()}); haptic("ok"); });
}

/* ================= Tournament ================= */
const TOUR_PTS=[5,3,2];
function ranking(g){
  const sc=o=>Object.keys(o||{}).filter(u=>o[u]>0).sort((a,b)=>o[b]-o[a]);
  switch(g.kind){
    case "thirty": case "letters": case "whoami": case "career": return sc(g.scores);
    case "combo": case "xi": case "degrees": case "deepcut": return sc(g.scores);
    case "worldcup": return ENG.worldcup.order(g).filter(u=>((g.goals||{})[u]||0)>0||((g.reach||{})[u]||0)>0);
    case "chain": return [g.winner,...arr(g.outOrder).slice().reverse()].filter(Boolean).filter((u,i,a)=>a.indexOf(u)===i);
    case "linkup": { const c=g.counts||{}; return g.seats.filter(s=>!s.cpu).map(s=>s.id).sort((a,b)=>a===g.winner?-1:b===g.winner?1:(c[a]||0)-(c[b]||0)); }
    case "close": if(g.mode==="coop") return [g.winner,...arr(g.order).filter(u=>u!==g.winner)].filter(Boolean);
      return arr(g.players).filter(u=>S.progress[u]&&S.progress[u].g>0).sort((a,b)=>{ const A=S.progress[a]||{},B=S.progress[b]||{}; if(!!A.done!==!!B.done) return A.done?-1:1; if(A.done) return A.t-B.t; return (A.b||1e9)-(B.b||1e9); });
  }
  return [];
}
const tourOn=()=>S.meta&&S.meta.tour&&!S.meta.tour.done;
const TOUR_WAIT=20000;   // the next tournament game starts on its own after this, the host can skip ahead
async function tourScore(){
  const g=S.game; if(!tourOn()||!g||g.phase!=="over"||g.tourDone) return;
  const order=ranking(g), all=participants(g), pts=Object.assign({},S.meta.tour.pts||{});
  all.forEach(u=>{ const i=order.indexOf(u); pts[u]=(pts[u]||0)+(i>=0&&i<3?TOUR_PTS[i]:1); });
  await S.net.set(R("meta/tour/pts"),pts);
  const g2=clone(g); g2.tourDone=true; g2.tourNextAt=now()+TOUR_WAIT; await setGame(g2);
  if(order[0]) sys(`🏆 Tournament: ${pname(order[0])} takes ${TOUR_PTS[0]} points`);
}
function tourTable(){
  const t=S.meta.tour, pts=t.pts||{};
  return `<div class="ol-tourbox"><div class="section-label"><span>🏆 Tournament · game ${Math.min(t.idx+1,t.list.length)} of ${t.list.length}</span><span>${arr(t.list).map((k,i)=>`${i<t.idx?"✓":i===t.idx?"▶":"·"} ${GAMES[k].name}`).join("  ")}</span></div>
    ${S.game&&S.game.phase==="over"&&S.game.tourNextAt?`<p class="note ol-tourwait" data-ends="${S.game.tourNextAt}">⏱ <b>${Math.max(0,Math.ceil((S.game.tourNextAt-now())/1000))}</b>s · <span>${t.list[t.idx+1]?"Next up: "+E(GAMES[t.list[t.idx+1]].name):"The champion is crowned next"}</span></p>`:""}
    <div class="standings">${Object.keys(pts).sort((a,b)=>pts[b]-pts[a]).map(u=>`<div><span>${E(pav(u))} ${E(pname(u))}</span><b>${pts[u]}</b></div>`).join("")||`<div><span>No points yet</span><b>0</b></div>`}</div></div>`;
}
async function tourStart(list,theme){
  if(!list.length) return;
  const settings=Object.assign({},GAMES[list[0]].def,GAMES[list[0]].set.theme?{theme}:{});
  await S.net.update(R("meta"),{tour:{id:pushKey(),list,idx:0,pts:{},theme,done:false},game:list[0],settings});
  S.meta=Object.assign({},S.meta,{game:list[0],settings}); await startGame();
  sys(`🏆 Tournament started: ${list.map(k=>GAMES[k].name).join(" → ")}`);
}
async function tourNext(){
  const t=S.meta.tour; if(!t||t.done||!S.game||S.game.phase!=="over") return;   // already moved on (button and countdown can race)
  const idx=t.idx+1;
  if(idx>=t.list.length){
    const pts=t.pts||{}, champ=Object.keys(pts).sort((a,b)=>pts[b]-pts[a])[0];
    await S.net.update(R("meta/tour"),{done:true,idx});
    if(champ){ await award([champ],5,true); sys(`👑 ${pname(champ)} is the tournament champion!`); }
    await S.net.set(R("meta/tour/champ"),champ||"");
    return toLobby();
  }
  const k=t.list[idx], settings=Object.assign({},GAMES[k].def,GAMES[k].set.theme?{theme:t.theme}:{});
  await S.net.update(R("meta"),{"tour/idx":idx,game:k,settings});
  S.meta=Object.assign({},S.meta,{game:k,settings}); await startGame();
}
let champShown=null;
function championHTML(){
  const t=S.meta.tour; if(!t||!t.done) return "";
  const pts=t.pts||{}, order=Object.keys(pts).sort((a,b)=>pts[b]-pts[a]);
  if(champShown!==t.id){ champShown=t.id; if(order[0]===S.uid){ SFX.play("win"); const k="arc-tour-"+t.id; if(!ls.get(k,false)){ ls.set(k,true); addStats({tour:1}); track("tourwin"); } } confetti(); }
  const pod=[order[1],order[0],order[2]];
  return `<div class="panel ol-champ"><div class="section-label"><span>Tournament over</span></div>
    <h3 class="view-title" style="font-size:34px">👑 ${E(order[0]?pname(order[0]):"Nobody")} is the champion</h3>
    <div class="podium">${pod.map((u,i)=>u?`<div class="pod p${[2,1,3][i]}"><span class="ol-av big">${E(pav(u))}</span><b>${E(pname(u))}</b><span class="step">${[2,1,3][i]}</span><small>${pts[u]} pts</small></div>`:`<div class="pod empty"></div>`).join("")}</div>
    ${S.host?`<div class="actions"><button class="btn ghost" id="ol-tclear">Close tournament</button></div>`:""}</div>`;
}
function tourPanel(){
  if(!S.host) return S.meta.tour&&!S.meta.tour.done?tourTable():"";
  const sel=S.tourPick||(S.tourPick=["close","thirty","whoami","chain"]);
  return `<div class="ol-tourset">
    <div class="seg" id="ol-tpick">${Object.entries(GAMES).map(([k,g])=>`<button type="button" data-t="${k}" aria-pressed="${sel.includes(k)}">${g.name}</button>`).join("")}</div>
    <div class="field"><span>Theme for every game</span><select id="ol-ttheme" aria-label="Tournament theme">${THEME_OPTS.map(([k,l])=>`<option value="${k}">${l}</option>`).join("")}</select></div>
    <div class="actions"><button class="btn" id="ol-tgo">Start tournament (${sel.length} games)</button><span class="note">Points per game: 1st ${TOUR_PTS[0]}, 2nd ${TOUR_PTS[1]}, 3rd ${TOUR_PTS[2]}, everyone else 1.</span></div></div>`;
}
function bindTourPanel(){
  const p=q("ol-tpick"); if(!p) return;
  p.querySelectorAll("button").forEach(b=>b.onclick=()=>{ const k=b.dataset.t, s=S.tourPick; const i=s.indexOf(k); if(i>=0) s.splice(i,1); else s.push(k); b.setAttribute("aria-pressed",String(i<0)); q("ol-tgo").textContent=`Start tournament (${s.length} games)`; q("ol-tgo").disabled=!s.length; });
  q("ol-tgo").onclick=()=>{ const order=Object.keys(GAMES).filter(k=>S.tourPick.includes(k)); if(order.includes("linkup")&&onlineUids().length<2){ toast("Link Up needs 2 people. Remove it or invite a friend."); return; } tourStart(order,q("ol-ttheme").value); };
}

/* ================= Leaderboards ================= */
function monthKey(){ const d=new Date(now()); return d.getUTCFullYear()+"-"+String(d.getUTCMonth()+1).padStart(2,"0"); }
function trackSeason(){
  const mine=S.players[S.uid]; if(!mine||S.net.kind!=="firebase") return;
  const p=mine.pts||0, w=mine.wins||0;
  if(S.seen==null){ S.seen={p,w}; return; }
  const dp=p-S.seen.p, dw=w-S.seen.w; S.seen={p,w};
  if(dp>0||dw>0) S.net.tx(`seasons/${monthKey()}/${S.uid}`,c=>({n:S.profile.name,a:S.profile.av,pts:((c&&c.pts)||0)+Math.max(0,dp),wins:((c&&c.wins)||0)+Math.max(0,dw)})).catch(()=>{});
}
async function postDaily(d){
  if(!S.net||S.net.kind!=="firebase"||!S.net.auth.signedIn()||!S.profile.name){ ls.set("arc-daily-pending",d); return; }
  const path=`daily/${d.date}/${S.net.uid()}`;
  try{ if(await S.net.get(path)) return; await S.net.set(path,{n:S.profile.name,a:S.profile.av,g:d.won?d.guesses:999,h:d.hints,won:!!d.won,ts:now()}); ls.set("arc-daily-pending",null); toast("Your result is on today's leaderboard 🏆"); }catch(e){}
}
window.addEventListener("cc-daily-done",async e=>{ const d0=e.detail||{}; if(d0.won){ track("daily"); if(d0.guesses<=6) track("daily6"); }
  try{ if(!S.net) S.net=await getNet(); await postDaily(e.detail); }catch(err){} });
async function renderLeaders(){
  const main=q("ol-main"); S.view="leaders";
  main.innerHTML=`<h2 class="view-title">Leaderboards</h2>
    <div class="tabs tabs3" role="tablist"><button class="tab" role="tab" id="lb-m" aria-selected="true">This month</button><button class="tab" role="tab" id="lb-d" aria-selected="false">Daily match</button><button class="tab" role="tab" id="lb-r" aria-selected="false">Ratings</button></div>
    <div class="panel" id="lb-body"><p class="note">Loading…</p></div>
    <div class="actions"><button class="btn ghost" data-go="online">← Play online</button></div>`;
  const body=q("lb-body");
  const row=(i,r,me,val,sub)=>`<div class="ol-brow${me?" me":""}"><b class="pts" style="min-width:2.2ch;text-align:left">${i+1}</b><span class="ol-av">${E(r.a||"⚽")}</span><span class="nm">${E(r.n||"Player")}</span><span class="st">${sub}</span><b class="pts">${val}</b></div>`;
  const show=async which=>{
    q("lb-m").setAttribute("aria-selected",String(which==="m")); q("lb-d").setAttribute("aria-selected",String(which==="d")); q("lb-r").setAttribute("aria-selected",String(which==="r"));
    if(S.net.kind!=="firebase"){ body.innerHTML=`<p class="note" style="margin:0">Leaderboards need online play, which isn't switched on in demo mode.</p>`; return; }
    body.innerHTML=`<p class="note">Loading…</p>`;
    try{
      if(which==="r"){
        const v=await S.net.top("users","st/elo",100,false)||{};
        const rows=Object.entries(v).filter(([u,r])=>r&&r.st&&r.st.games).sort((a,b)=>(b[1].st.elo||1000)-(a[1].st.elo||1000));
        body.innerHTML=`<p class="note" style="margin:0">Ratings go up and down after every ranked online game, like chess Elo. Everyone starts at 1000. Divisions: 🥉 Bronze · 🥈 Silver 1100 · 🥇 Gold 1300 · 💠 Platinum 1500 · 👑 Legend 1700.</p>`+(rows.map(([u,r],i)=>{ const d=division(r.st.elo); return row(i,r,u===S.uid,r.st.elo||1000,`${d.icon} ${d.name} · ${r.st.games} games`); }).join("")||`<p class="note">No rated players yet.</p>`);
        return;
      }
      if(which==="m"){
        const v=await S.net.top(`seasons/${monthKey()}`,"pts",100,false)||{};
        const rows=Object.entries(v).sort((a,b)=>(b[1].pts||0)-(a[1].pts||0)||(b[1].wins||0)-(a[1].wins||0));
        body.innerHTML=`<p class="note" style="margin:0">Win online games in any room to earn points. A new season starts every month.</p>`+(rows.map(([u,r],i)=>row(i,r,u===S.uid,r.pts||0,`${r.wins||0} win${r.wins===1?"":"s"}`)).join("")||`<p class="note">No points yet this month. Be the first!</p>`);
      } else {
        const d=new Date(), ds=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
        const v=await S.net.top(`daily/${ds}`,"g",100,true)||{};
        const rows=Object.entries(v).sort((a,b)=>(b[1].won-a[1].won)||(a[1].g-b[1].g)||(a[1].h-b[1].h)||(a[1].ts-b[1].ts));
        body.innerHTML=`<p class="note" style="margin:0">Play today's <b>Daily match</b> in Guess the Player while signed in, and your result appears here. Fewest guesses wins.</p>`+(rows.map(([u,r],i)=>row(i,r,u===S.uid,r.won?r.g:"–",r.won?`${r.h} hint${r.h===1?"":"s"}`:"gave up")).join("")||`<p class="note">Nobody has posted today yet.</p>`)+`<div class="actions"><a class="btn primary" href="#close" style="text-decoration:none">Play today's match</a></div>`;
      }
    }catch(e){ body.innerHTML=`<p class="note" style="margin:0">Couldn't load the leaderboard. If you run this site, publish the latest database.rules.json in Firebase.</p>`; }
  };
  q("lb-m").onclick=()=>show("m"); q("lb-d").onclick=()=>show("d"); q("lb-r").onclick=()=>show("r"); show("m");
}

/* ================= Who Am I? ================= */
const REGION_NAMES={UEFA:"Europe",CONMEBOL:"South America",CAF:"Africa",AFC:"Asia",CONCACAF:"North or Central America",OFC:"Oceania"};
const POSN={GK:"goalkeeper",CB:"centre-back",FB:"full-back",DM:"defensive midfielder",CM:"central midfielder",AM:"attacking midfielder",W:"winger",ST:"striker"};
const WHO_N=10;
function whoClues(id){
  const p=PLAYERS[id], cp=CC.PLAYERS[id], K=COUNTRIES[p.k];
  const timeline=[...cp.stints].filter(s=>s.a).sort((a,b)=>a.a-b.a).map(s=>CC.CLUBS[s.c].name);
  const names=[...new Set(timeline.length?timeline:[...cp.clubs.keys()].map(c=>CC.CLUBS[c].name))];
  const famous=[...p.clubs].sort((a,b)=>clubFame[b]-clubFame[a])[0];
  const famousName=CLUBS[famous].name;
  const other=names.filter(n=>n!==famousName);
  const abroad=[...p.leagues].filter(l=>l!==p.k);
  const playedIn=k=>{ const n=leagueName(k); return n.startsWith("football in")?`Has played ${n}`:`Has played in the ${n}`; };
  const ini=p.base.split(/\s+/).filter(Boolean).map(w=>w[0].toUpperCase()+".").join(" ");
  return [
    `Represents a country in ${REGION_NAMES[K.conf]||"world football"}`,
    (n=>`Plays as ${/^[aeiou]/.test(n)?"an":"a"} ${n}`)(POSN[p.pos]||"footballer"),
    `Born in the ${Math.floor(p.born/10)*10}s`,
    p.clubs.size>1?`Has played for ${p.clubs.size} different clubs`:"Has spent the whole career at one club",
    abroad.length?playedIn(pickOne(abroad)):`Has only played club football in ${K.name}`,
    `Born in ${p.born}`,
    `Nationality: ${K.flag} ${K.name}`,
    other.length?`Has played for ${pickOne(other)}`:`Never left ${famousName}`,
    `Has played for ${famousName}`,
    `Initials: ${ini}`
  ];
}
function whoPool(lv,theme){
  const th=THEMES[theme]||THEMES.all;
  const pool=PLAYERS.filter(p=>p.tier<=lv&&p.clubs.size>=2&&(!th.t||th.t(p)));
  return pool.length>=10?pool:PLAYERS.filter(p=>p.tier===0&&p.clubs.size>=2);
}
const clueList=(cl,n)=>`<ol class="clues">${cl.slice(0,n).map(c=>`<li class="on">${E(c)}</li>`).join("")}${n<cl.length?`<li class="next">Clue ${n+1} of ${cl.length} on its way…</li>`:""}</ol>`;

const WA={key:null,lockUntil:0,wrong:0,pending:false};
ENG.whoami={
  async start(set){
    const pool=whoPool(+set.level,set.theme), total=+set.rounds, used=new Set(), rounds=[];
    while(rounds.length<total){ const p=pickOne(pool); if(used.has(p.id)&&used.size<pool.length) continue; used.add(p.id); rounds.push({sx:enc(p.id),cl:whoClues(p.id)}); }
    const t=now()+3500;
    return {kind:"whoami",at:now(),round:0,total,rounds,clueMs:(+set.secs||7)*1000,startsAt:t,phase:"play",scores:{},res:{},players:onlineUids(),theme:set.theme||"all"};
  },
  nOf(g){ return arr(arr(g.rounds)[g.round].cl).length||WHO_N; },
  clueIdx(g){ return Math.max(-1,Math.min(this.nOf(g)-1,Math.floor((now()-g.startsAt)/g.clueMs))); },
  endAt(g){ return g.startsAt+this.nOf(g)*g.clueMs+6000; },
  secret(g){ return CC.PLAYERS[dec(arr(g.rounds)[g.round].sx)]; },
  async hostTick(){
    const g=S.game;
    if(g.phase==="play"){
      const ans=S.answers[g.round]||{}, act=g.players.filter(u=>S.players[u]&&S.players[u].online);
      if((act.length&&act.every(u=>ans[u]))||now()>this.endAt(g)) await this.score();
    } else if(g.phase==="results"&&now()>g.nextAt) await this.next();
  },
  async score(){
    const g=clone(S.game); if(g.phase!=="play") return;
    const ans=S.answers[g.round]||{}; const solv=Object.keys(ans).sort((a,b)=>ans[a].t-ans[b].t);
    const res={}; g.scores=g.scores||{};
    solv.forEach((u,i)=>{ const p=Math.max(1,WHO_N-ans[u].c)+(i===0?2:0); res[u]={p,c:ans[u].c}; g.scores[u]=(g.scores[u]||0)+p; });
    g.res=g.res||{}; g.res["r"+g.round]=res; g.phase="results"; g.nextAt=now()+15000;
    await setGame(g);
    sys(`❓ It was ${this.secret(g).name}${solv.length?` · ${pname(solv[0])} got it first (clue ${ans[solv[0]].c+1})`:" · nobody got it"}`);
  },
  async next(){
    const g=clone(S.game); if(g.phase!=="results") return;
    if(g.round+1>=g.total){
      g.phase="over"; await setGame(g);
      const sc=g.scores||{}, best=Math.max(0,...Object.values(sc)), win=Object.keys(sc).filter(u=>sc[u]===best&&best>0);
      if(win.length){ await award(win,2,true); sys(`🏆 ${win.map(pname).join(" & ")} won Who Am I? with ${best} points`); }
      return;
    }
    g.round++; g.phase="play"; g.startsAt=now()+3500; delete g.nextAt; await setGame(g);
  },
  guess(p){
    const g=S.game; if(g.phase!=="play") return; const fb=q("wa-fb");
    const ans=(S.answers[g.round]||{})[S.uid]; if(ans) return;
    if(now()<WA.lockUntil){ return; }
    const c=this.clueIdx(g); if(c<0) return;
    if(p.id===this.secret(g).id){
      S.net.set(R(`answers/${g.round}/${S.uid}`),{t:now()-g.startsAt,c}); if(c<=2) track("early");
      fb.className="feedback ok"; fb.textContent=`✓ Correct! ${p.name} on clue ${c+1}.`; SFX.play("win");
    } else {
      WA.wrong++; WA.lockUntil=now()+2500; fb.className="feedback err"; fb.textContent=`✗ Not ${p.name}. Wait 2 seconds…`; SFX.play("bad");
    }
    refresh();
  },
  render(st){
    const g=S.game, gm=GAMES[g.kind];
    if(g.phase==="over"){
      if(skel(st,`wa-over-${g.at}`,`<h3 class="view-title" style="font-size:34px">Full time</h3><div id="wa-stand"></div><div id="wa-end"></div>`)){
        const sc=g.scores||{}; q("wa-stand").innerHTML=`<div class="standings">${Object.keys(sc).sort((a,b)=>sc[b]-sc[a]).map(u=>`<div><span>${E(pav(u))} ${E(pname(u))}</span><b>${sc[u]}</b></div>`).join("")||"<div><span>Nobody scored</span><b>0</b></div>"}</div>`;
        q("wa-end").innerHTML=endButtons(); bindEnd(st);
        const best=Math.max(0,...Object.values(sc)); if(sc[S.uid]===best&&best>0){ SFX.play("win"); confetti(); }
      }
      return;
    }
    const rd=arr(g.rounds)[g.round], secret=this.secret(g);
    if(g.phase==="results"){
      if(skel(st,`wa-res-${g.startsAt}`,`<div class="prompt"><span class="who">${gm.name} · round ${g.round+1} of ${g.total} · results${themeTag(g)}</span><span class="cat">It was ${E(secret.name)}</span></div>
          <div id="wa-reveal"></div>${clueList(arr(rd.cl),arr(rd.cl).length)}
          <div id="wa-res"></div><div class="section-label"><span>Total</span></div><div id="wa-tot"></div>
          <div class="actions">${S.host?`<button class="btn primary" id="wa-next">${g.round+1>=g.total?"Final results":"Next player"}</button>`:""}<span class="note" id="wa-auto"></span></div>`)){
        q("wa-reveal").innerHTML=revealCard(secret);
        const res=(g.res||{})["r"+g.round]||{};
        q("wa-res").innerHTML=Object.keys(res).sort((a,b)=>res[b].p-res[a].p).map(u=>`<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">clue ${res[u].c+1}</span><b class="pts">+${res[u].p}</b></div>`).join("")||`<p class="note">Nobody named the player this round.</p>`;
        const sc=g.scores||{}; q("wa-tot").innerHTML=`<div class="standings">${Object.keys(sc).sort((a,b)=>sc[b]-sc[a]).map(u=>`<div><span>${E(pav(u))} ${E(pname(u))}</span><b>${sc[u]}</b></div>`).join("")||"<div><span>No points yet</span><b>0</b></div>"}</div>`;
        if(q("wa-next")) q("wa-next").onclick=()=>Host.run(()=>this.next());
      }
      return;
    }
    const inGame=g.players.includes(S.uid);
    if(skel(st,`wa-play-${g.startsAt}`,`<div class="prompt"><span class="who">${gm.name} · round ${g.round+1} of ${g.total}${themeTag(g)}</span><span class="cat">${g.kind==="career"?"Whose career is this?":"Name the mystery footballer"}</span></div>
        <div class="ol-count" id="wa-count"></div>
        <div class="clock" id="wa-clock"><b id="wa-pts">10</b><span class="bar"><i id="wa-bar"></i></span><span class="note" id="wa-next-in"></span></div>
        ${inGame?`<div class="search"><input id="wa-in" type="text" autocomplete="off" spellcheck="false" placeholder="Who is it?" aria-label="Guess the mystery player"><div class="suggest" id="wa-sug" role="listbox" hidden></div></div>`:`<div class="ol-note">You joined mid-game. You'll play from the next game.</div>`}
        <div class="feedback" id="wa-fb" aria-live="polite"></div>
        <div id="wa-clues"></div>
        <div class="section-label"><span>Live</span><span>Earlier clue = more points · first correct +2</span></div><div class="ol-board" id="wa-live"></div>`)){
      WA.lockUntil=0; WA.wrong=0;
      if(inGame) ccSearch(q("wa-in"),q("wa-sug"),p=>this.guess(p),()=>false);
      this.clientTick();
    }
    const ans=S.answers[g.round]||{};
    q("wa-live").innerHTML=g.players.map(u=>`<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${ans[u]?`✓ got it on clue ${ans[u].c+1}`:"thinking…"}</span><b class="pts">${(g.scores||{})[u]||0}</b></div>`).join("");
  },
  clientTick(){
    const g=S.game; if(!g||!(g.kind==="whoami"||g.kind==="career")||g.phase!=="play") { if(g&&g.phase==="results"){ const a=q("wa-auto"); if(a) a.textContent=`Next player in ${Math.max(0,Math.ceil((g.nextAt-now())/1000))}s`; } return; }
    const cnt=q("wa-count"); if(!cnt) return;
    const t=now(), c=this.clueIdx(g), rd=arr(g.rounds)[g.round];
    if(t<g.startsAt){ const s=Math.ceil((g.startsAt-t)/1000); if(cnt.textContent!==String(s)){ cnt.textContent=String(s); SFX.play("tick"); } }
    else if(cnt.textContent){ cnt.textContent=""; SFX.play("go"); }
    const shown=c+1, box=q("wa-clues");
    if(box.dataset.n!==String(shown)){ box.dataset.n=String(shown); box.innerHTML=clueList(arr(rd.cl),shown); if(shown>1) SFX.play("draw"); }
    const mine=(S.answers[g.round]||{})[S.uid];
    const ptsNow=Math.max(1,WHO_N-Math.max(0,c));
    q("wa-pts").textContent=mine?"✓":ptsNow;
    const NN=this.nOf(g), nextAt=g.startsAt+(c+1)*g.clueMs, frac=c>=NN-1?0:Math.max(0,(nextAt-t)/g.clueMs);
    q("wa-bar").style.width=(t<g.startsAt?100:frac*100)+"%";
    q("wa-next-in").textContent=mine?"You got it! Waiting for the others…":c>=NN-1?"Last clue":`points now · next clue in ${Math.ceil(Math.max(0,nextAt-t)/1000)}s`;
    const inp=q("wa-in"); if(inp){ const dis=!!mine||t<g.startsAt||t<WA.lockUntil; if(inp.disabled!==dis){ inp.disabled=dis; if(!dis) inp.focus(); } }
  }
};

/* Who Am I? on your own (no account needed) */
const WhoSolo={
  kind:"whoami",
  title(){ return this.kind==="career"?"Career Path":"Who Am I?"; },
  clues(id){ return this.kind==="career"?careerClues(id):whoClues(id); },
  pool(lv,th){ return this.kind==="career"?careerPool(lv,th):whoPool(lv,th); },
  open(kind){
    this.kind=kind||"whoami";
    const main=q("ol-main"); S.view=this.kind;
    const cfg=ls.get("arc-who",{level:"0",theme:"all"}); const bestKey=this.kind==="career"?"arc-career-best":"arc-who-best";
    main.innerHTML=`<h2 class="view-title">${this.title()}</h2>
      <p class="lede">${this.kind==="career"?"A player's career appears club by club, oldest first. Name the player as early as you can: the first club is worth 10 points, each extra club costs 1, and a wrong guess costs 1. Five players per game.":`Clues appear one at a time. Name the mystery footballer as early as you can: the first clue is worth 10 points, each extra clue costs 1, and a wrong guess costs 1. Five players per game.`}</p>
      <div class="panel" id="ws-setup"></div>
      <p class="note">Want to play with friends? Choose <b>${this.title()}</b> in an online room.</p>`;
    const s=q("ws-setup");
    s.appendChild(field("Mystery player from",seg("ws-l",[["0","Stars"],["1","Well known"]],cfg.level,v=>cfg.level=v)));
    const sel=document.createElement("select"); sel.id="ws-theme"; sel.setAttribute("aria-label","Theme"); sel.innerHTML=THEME_OPTS.map(([k,l])=>`<option value="${k}">${l}</option>`).join(""); sel.value=cfg.theme;
    sel.onchange=()=>cfg.theme=sel.value; s.appendChild(field("Theme",sel));
    const best=ls.get(bestKey,0);
    const go=document.createElement("button"); go.className="btn primary go"; go.textContent="Start"+(best?` · best ${best}`:"");
    go.onclick=()=>{ ls.set("arc-who",cfg); this.start(+cfg.level,cfg.theme); }; s.appendChild(go);
  },
  start(lv,theme){
    const pool=this.pool(lv,theme), ids=[]; while(ids.length<5){ const p=pickOne(pool); if(!ids.includes(p.id)||ids.length>=pool.length) ids.push(p.id); }
    this.st={lv,theme,ids,round:0,score:0,shown:1,pts:WHO_N,clues:this.clues(ids[0]),done:false,log:[]};
    this.paint();
  },
  paint(){
    const st=this.st, main=q("ol-main"), secret=CC.PLAYERS[st.ids[st.round]];
    main.innerHTML=`<h2 class="view-title">${this.title()}</h2>
      <div class="prompt"><span class="who">Player ${st.round+1} of 5 · score ${st.score}${THEMES[st.theme]&&THEMES[st.theme].t?" · "+THEMES[st.theme].l:""}</span><span class="cat">${st.done?E(secret.name):"Worth "+st.pts+" points"}</span></div>
      ${st.done?revealCard(secret):""}
      ${st.done?"":`<div class="search"><input id="ws-in" type="text" autocomplete="off" spellcheck="false" placeholder="Who is it?" aria-label="Guess the mystery player"><div class="suggest" id="ws-sug" hidden></div></div>`}
      <div class="feedback" id="ws-fb" aria-live="polite">${st.msg||""}</div>
      <div class="actions">${st.done?`<button class="btn primary" id="ws-next">${st.round<4?"Next player":"See your score"}</button>`:`<button class="btn" id="ws-clue" ${st.shown>=st.clues.length?"disabled":""}>${this.kind==="career"?"Next club (−1)":"Next clue (−1)"}</button><button class="btn ghost" id="ws-give">Give up</button>`}</div>
      ${clueList(st.clues,st.done?st.clues.length:st.shown)}`;
    if(!st.done){
      ccSearch(q("ws-in"),q("ws-sug"),p=>this.guess(p),()=>false); q("ws-in").focus();
      q("ws-clue").onclick=()=>{ st.shown++; st.pts=Math.max(1,st.pts-1); st.msg=""; SFX.play("draw"); this.paint(); };
      q("ws-give").onclick=()=>{ st.done=true; st.msg="No points for this one."; SFX.play("bad"); this.paint(); };
    } else q("ws-next").onclick=()=>this.next();
  },
  guess(p){
    const st=this.st, secret=CC.PLAYERS[st.ids[st.round]];
    if(p.id===secret.id){ st.score+=st.pts; st.done=true; st.msg=`✓ Correct! +${st.pts} points`; SFX.play("win"); if(st.shown<=3) track("early"); }
    else { st.pts=Math.max(1,st.pts-1); st.msg=`✗ Not ${p.name}. −1 point`; SFX.play("bad"); }
    this.paint();
  },
  next(){
    const st=this.st;
    if(st.round>=4){
      const bk=this.kind==="career"?"arc-career-best":"arc-who-best"; const best=Math.max(ls.get(bk,0),st.score); ls.set(bk,best); if(st.score>=best&&st.score>0) confetti();
      q("ol-main").innerHTML=`<h2 class="view-title">${this.title()}</h2><div class="panel"><div style="display:flex;align-items:flex-end;gap:12px"><span class="score-big">${st.score}</span><span class="note">points out of 50 · best ${best}</span></div>
        <div class="actions"><button class="btn primary" id="ws-again">Play again</button><button class="btn ghost" id="ws-set">Change settings</button></div></div>`;
      q("ws-again").onclick=()=>this.start(st.lv,st.theme); q("ws-set").onclick=()=>this.open(this.kind); return;
    }
    st.round++; st.shown=1; st.pts=WHO_N; st.done=false; st.msg=""; st.clues=this.clues(st.ids[st.round]); this.paint();
  }
};

/* ================= Time helpers ================= */
function ago(ts){
  if(!ts) return "a while ago";
  const s=Math.max(0,(now()-ts)/1000); if(s<60) return "just now";
  const m=s/60; if(m<60) return `${Math.floor(m)} min ago`;
  const h=m/60; if(h<24) return `${Math.floor(h)} h ago`;
  const d=h/24; if(d<2) return "yesterday"; if(d<30) return `${Math.floor(d)} days ago`;
  return new Date(ts).toLocaleDateString();
}

/* ================= Public / private rooms ================= */
const MAX_OPTS=[2,4,6,8,10,12,16,20];
const LINKUP_MAX=8;
let lobbyT=0, lobbyTm=null;
function syncLobby(force){
  if(!S.host||!S.meta||!S.code) return;
  const t=Date.now();
  if(!force&&t-lobbyT<2500){ clearTimeout(lobbyTm); lobbyTm=setTimeout(()=>syncLobby(true),2600); return; }
  lobbyT=t; const m=S.meta;
  if(m.vis!=="public"){ S.net.remove(`lobby/${S.code}`).catch(()=>{}); return; }
  S.net.set(`lobby/${S.code}`,{t:m.title||`${pname(m.host)}'s room`,g:m.game,h:pname(m.host),a:pav(m.host),n:onlineUids().length,m:m.max||8,st:m.status||"lobby",ts:now()}).catch(()=>{});
}
function visTag(){
  const m=S.meta; if(!m) return "";
  const n=onlineUids().length, mx=m.max||8;
  return `${m.vis==="public"?"🌍 Public":"🔒 Private"} · ${n}/${mx} players${m.ranked===false?"":" · 🏆 ranked"}`;
}
function roomSettingsHTML(){
  const m=S.meta, mx=m.max||8;
  if(!S.host) return `<div class="ol-note">${E(visTag())}${m.vis==="public"?` · listed as “${E(m.title||pname(m.host)+"'s room")}”`:" · join with the code only"}</div>`;
  return `<div class="ol-roomsetbody">
    <div class="field"><span>Who can join</span><div class="seg" id="rs-vis"><button type="button" data-v="private" aria-pressed="${m.vis!=="public"}">🔒 Private · code only</button><button type="button" data-v="public" aria-pressed="${m.vis==="public"}">🌍 Public · anyone can find it</button></div></div>
    <div class="field"><span>Ranked (rating changes after each game)</span><div class="seg" id="rs-rank"><button type="button" data-v="1" aria-pressed="${m.ranked!==false}">🏆 Ranked</button><button type="button" data-v="0" aria-pressed="${m.ranked===false}">Just for fun</button></div></div>
    <div class="field"><span>Max players</span><div class="seg" id="rs-max">${MAX_OPTS.map(v=>`<button type="button" data-v="${v}" aria-pressed="${v===mx}">${v}</button>`).join("")}</div></div>
    ${m.vis==="public"?`<div class="field"><span>Room name in the public list</span><input id="rs-title" maxlength="28" value="${E(m.title||"")}" placeholder="${E(pname(m.host))}'s room" class="ol-text"></div>`:""}</div>`;
}
function bindRoomSettings(){
  const v=q("rs-vis"); if(!v) return;
  v.querySelectorAll("button").forEach(b=>b.onclick=()=>S.net.set(R("meta/vis"),b.dataset.v));
  q("rs-rank").querySelectorAll("button").forEach(b=>b.onclick=()=>S.net.set(R("meta/ranked"),b.dataset.v==="1"));
  q("rs-max").querySelectorAll("button").forEach(b=>b.onclick=()=>{ const n=+b.dataset.v, cur=onlineUids().length; if(n<cur){ toast(`There are already ${cur} players here.`); return; } S.net.set(R("meta/max"),n); });
  const t=q("rs-title"); if(t) t.onchange=()=>S.net.set(R("meta/title"),t.value.trim().slice(0,28)||null);
}
let pubSub=null, PUB={};
function stopPub(){ if(pubSub){ pubSub(); pubSub=null; } }
function pubRows(){ const t=now(); return Object.entries(PUB||{}).filter(([c,r])=>r&&r.n>0&&t-(r.ts||0)<3*60e3).sort((a,b)=>(a[1].st==="lobby"?-1:0)-(b[1].st==="lobby"?-1:0)||(b[1].n-a[1].n)); }
function paintPub(){
  const el=q("ol-pub"); if(!el) return;
  const rows=pubRows();
  el.innerHTML=rows.map(([c,r])=>{ const full=r.n>=r.m; return `<div class="ol-brow pub-row"><span class="ol-av">${E(r.a||"⚽")}</span><span class="nm">${E(r.t)}<small class="fr-st">${E((GAMES[r.g]||{}).name||"")} · host ${E(r.h)} · ${r.st==="playing"?"playing now":"in the lobby"}</small></span><span class="st">${r.n}/${r.m}</span><button class="btn${full?"":" primary"}" data-pj="${E(c)}" ${full?"disabled":""}>${full?"Full":"Join"}</button></div>`; }).join("")||`<p class="note" style="margin:0">No public rooms right now. Create one and it will show up here for everyone.</p>`;
  el.querySelectorAll("[data-pj]").forEach(b=>b.onclick=()=>enterRoom(b.dataset.pj));
  const qj=q("ol-quick"); if(qj) qj.disabled=!rows.some(([c,r])=>r.n<r.m);
}
function startPub(){ stopPub(); pubSub=S.net.on("lobby",v=>{ PUB=v||{}; paintPub(); }); }
function quickJoin(){ const r=pubRows().find(([c,x])=>x.n<x.m); if(r) enterRoom(r[0]); else toast("No public room has space right now. Create one!"); }

/* ================= Friends, invites, presence ================= */
const SO={on:false,subs:[],code:null,friends:{},fusers:{},fsubs:{},reqIn:{},invites:{},seenInv:new Set(),dismissed:new Set(),ready:false};
const FC_ABC="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
async function socialStart(){
  if(SO.on||!S.net||!S.net.auth.signedIn()||!S.profile.name) return;
  SO.on=true; const uid=S.uid=S.net.uid(); ls.set("arc-online",true);
  try{
    const me=await S.net.get(`users/${uid}`)||{};
    if(!me.code){ for(let i=0;i<12&&!me.code;i++){ const c=Array.from({length:6},()=>FC_ABC[Math.floor(Math.random()*FC_ABC.length)]).join(""); const r=await S.net.tx(`fcodes/${c}`,cur=>cur?undefined:uid); if(r.committed) me.code=c; } }
    SO.code=me.code||"";
    await S.net.update(`users/${uid}`,{n:S.profile.name,a:S.profile.av,code:SO.code,room:S.code||null});
  }catch(e){ console.warn("social",e); }
  SO.subs.push(S.net.presenceAt(`users/${uid}`,{on:true,last:"__TS__"},{on:false,last:"__TS__"}));
  SO.subs.push(S.net.on(`friends/${uid}`,v=>{ SO.friends=v||{}; syncFriendSubs(); paintSocial(); }));
  SO.subs.push(S.net.on(`freq/${uid}`,v=>{ const old=SO.reqIn; SO.reqIn=v||{};
    Object.keys(SO.reqIn).forEach(f=>{ if(!old[f]&&SO.ready){ toast(`👥 ${SO.reqIn[f].n} sent you a friend request`); SFX.play("msg"); flashTitle(`👥 ${SO.reqIn[f].n} sent you a friend request`); } }); paintSocial(); }));
  SO.subs.push(S.net.on(`invites/${uid}`,v=>{ SO.invites=v||{}; paintInvites(); paintSocial(); }));
  setTimeout(()=>{ SO.ready=true; },2000);
  flushPendingStats(); registerPushToken();
  paintSocial();
}
function socialStop(){
  SO.subs.forEach(f=>{ try{f();}catch(e){} }); SO.subs=[];
  Object.values(SO.fsubs).forEach(f=>{ try{f();}catch(e){} }); SO.fsubs={};
  if(S.uid) S.net.update(`users/${S.uid}`,{on:false,last:now()}).catch(()=>{});
  Object.assign(SO,{on:false,friends:{},fusers:{},reqIn:{},invites:{},ready:false});
  paintSocial(); paintInvites();
}
function setMyRoom(code){ if(SO.on) S.net.update(`users/${S.uid}`,{room:code||null}).catch(()=>{}); }
function syncFriendSubs(){
  Object.keys(SO.fsubs).forEach(f=>{ if(!SO.friends[f]){ SO.fsubs[f](); delete SO.fsubs[f]; delete SO.fusers[f]; } });
  Object.keys(SO.friends).forEach(f=>{ if(!SO.fsubs[f]) SO.fsubs[f]=S.net.on(`users/${f}`,v=>{ const was=SO.fusers[f]&&SO.fusers[f].on; SO.fusers[f]=v||{}; if(SO.ready&&v&&v.on&&!was) toast(`🟢 ${v.n} is online`); paintSocial(); }); });
}
function statusOf(u){
  if(!u||!u.n) return {on:false,txt:"Offline"};
  if(u.on) return {on:true,txt:u.room?`Online · in room ${u.room}`:"Online now"};
  return {on:false,txt:`Last seen ${ago(u.last)}`};
}
function freshInvites(){ const t=now(); return Object.entries(SO.invites||{}).filter(([f,i])=>i&&t-(i.ts||0)<15*60e3&&i.code!==S.code&&!SO.dismissed.has(f+i.ts)); }
function paintInvites(){
  let bar=q("ol-invbar"); const list=freshInvites();
  if(!list.length){ if(bar) bar.remove(); return; }
  const [f,i]=list.sort((a,b)=>b[1].ts-a[1].ts)[0];
  if(!SO.seenInv.has(f+i.ts)){ SO.seenInv.add(f+i.ts); SFX.play("turn"); flashTitle(`🎮 ${i.n} invited you`); }
  if(!bar){ bar=document.createElement("div"); bar.id="ol-invbar"; bar.className="ol-invbar"; bar.setAttribute("role","alert"); document.body.appendChild(bar); }
  bar.innerHTML=`<span class="ol-av">${E(i.a)}</span><span class="t"><b>${E(i.n)}</b> invites you to play ${E(i.g||"")}<small>Room ${E(i.code)} · ${ago(i.ts)}</small></span><button class="btn" id="ib-join">Join</button><button class="btn ghost" id="ib-x" aria-label="Dismiss">✕</button>`;
  q("ib-join").onclick=()=>{ S.net.remove(`invites/${S.uid}/${f}`); bar.remove(); location.hash="join-"+i.code; };
  q("ib-x").onclick=()=>{ SO.dismissed.add(f+i.ts); S.net.remove(`invites/${S.uid}/${f}`); bar.remove(); };
}
async function addFriendByCode(raw){
  const code=String(raw||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
  if(code.length!==6) return toast("Friend codes have 6 characters.");
  if(code===SO.code) return toast("That's your own code 😄");
  const uid=await S.net.get(`fcodes/${code}`); if(!uid) return toast("No player has that friend code.");
  return sendRequest(uid);
}
async function sendRequest(uid){
  if(!SO.on) return toast("Sign in to add friends.");
  if(uid===S.uid) return;
  if(SO.friends[uid]) return toast("You're already friends.");
  if(SO.reqIn[uid]) return acceptReq(uid);
  await S.net.set(`freq/${uid}/${S.uid}`,{n:S.profile.name,a:S.profile.av,ts:now()});
  const sent=ls.get("arc-sent",{}); sent[uid]=Date.now(); ls.set("arc-sent",sent);
  toast("Friend request sent ✓"); paintSocial();
}
async function acceptReq(uid){
  await S.net.set(`friends/${S.uid}/${uid}`,{since:now()});
  await S.net.set(`friends/${uid}/${S.uid}`,{since:now()});
  await S.net.remove(`freq/${S.uid}/${uid}`);
  toast("You're now friends 🤝"); haptic("win"); track("friend");
}
const declineReq=uid=>S.net.remove(`freq/${S.uid}/${uid}`);
async function removeFriend(uid){ await S.net.remove(`friends/${S.uid}/${uid}`); await S.net.remove(`friends/${uid}/${S.uid}`); toast("Friend removed"); }
async function inviteFriend(uid){
  if(!S.code) return toast("Create or join a room first, then invite friends.");
  await S.net.set(`invites/${uid}/${S.uid}`,{code:S.code,n:S.profile.name,a:S.profile.av,g:(GAMES[S.meta.game]||{}).name||"",ts:now()});
  toast(`Invite sent to ${(SO.fusers[uid]||{}).n||"your friend"} ✓`); haptic("ok"); track("invite");
}
function relation(uid){ if(SO.friends[uid]) return "friend"; if(SO.reqIn[uid]) return "incoming"; const s=ls.get("arc-sent",{}); if(s[uid]&&Date.now()-s[uid]<7*864e5) return "sent"; return "none"; }
function friendsSorted(){ return Object.keys(SO.friends).map(u=>({u,d:SO.fusers[u]||{}})).sort((a,b)=>((b.d.on?1:0)-(a.d.on?1:0))||((b.d.last||0)-(a.d.last||0))); }
function badgeCount(){ return Object.keys(SO.reqIn||{}).length+freshInvites().length; }
function paintSocial(){
  const n=badgeCount();
  document.querySelectorAll(".fr-badge").forEach(b=>{ b.textContent=n||""; b.hidden=!n; });
  const body=q("fr-body");
  if(body&&S.view==="friends"){
    const reqs=Object.entries(SO.reqIn||{}), fr=friendsSorted();
    body.innerHTML=`${reqs.length?`<div class="panel"><h3 class="ol-h">Friend requests</h3>${reqs.map(([u,r])=>`<div class="ol-brow"><span class="ol-av">${E(r.a)}</span><span class="nm">${E(r.n)}<small class="fr-st">${ago(r.ts)}</small></span><button class="btn primary" data-acc="${E(u)}">Accept</button><button class="btn ghost" data-dec="${E(u)}">Decline</button></div>`).join("")}</div>`:""}
      <div class="panel"><h3 class="ol-h">Your friends · ${fr.length}</h3>${fr.map(({u,d})=>{ const st=statusOf(d);
        return `<div class="ol-brow fr-row"><span class="ol-av">${E(d.a||"⚽")}<i class="dot${st.on?" on":""}"></i></span><span class="nm"><a href="#u-${E(u)}" class="fr-link">${E(d.n||"Player")}</a><small class="fr-st${st.on?" on":""}">${E(st.txt)}</small></span>
          ${S.code&&d.room!==S.code?`<button class="btn" data-inv="${E(u)}">Invite</button>`:""}${d.on&&d.room&&d.room!==S.code?`<button class="btn primary" data-join="${E(d.room)}">Join</button>`:""}<button class="btn ghost" data-rm="${E(u)}" aria-label="Remove ${E(d.n||"friend")}">✕</button></div>`; }).join("")||`<p class="note" style="margin:0">No friends yet. Share your code, add someone's code above, or tap a player's name in any room.</p>`}</div>`;
    body.querySelectorAll("[data-acc]").forEach(b=>b.onclick=()=>acceptReq(b.dataset.acc));
    body.querySelectorAll("[data-dec]").forEach(b=>b.onclick=()=>declineReq(b.dataset.dec));
    body.querySelectorAll("[data-inv]").forEach(b=>b.onclick=()=>inviteFriend(b.dataset.inv));
    body.querySelectorAll("[data-join]").forEach(b=>b.onclick=()=>{ location.hash="join-"+b.dataset.join; });
    body.querySelectorAll("[data-rm]").forEach(b=>b.onclick=()=>{ if(b.dataset.sure){ removeFriend(b.dataset.rm); } else { b.dataset.sure="1"; b.textContent="Remove?"; b.classList.remove("ghost"); setTimeout(()=>{ if(b.isConnected){ delete b.dataset.sure; b.textContent="✕"; b.classList.add("ghost"); } },3000); } });
  }
  const inv=q("inv-friends"); if(inv) paintInviteFriends();
}
setInterval(()=>{ if(S.view==="friends") paintSocial(); if(S.view==="room") paintRoster(); },30000);
function renderFriends(){
  S.view="friends"; stopPub();
  const main=q("ol-main");
  main.innerHTML=`<h2 class="view-title">Friends</h2>
    <div class="ol-two">
      <div class="panel"><h3 class="ol-h">Your friend code</h3><div class="inv-code" style="text-align:left;font-size:40px">${E(SO.code||"……")}</div>
        <p class="note" style="margin:0">Send it to friends so they can add you. ${S.net.auth.user()&&!S.net.auth.user().isAnonymous?"":"As a guest your friends are saved on this device; sign in with Google to keep them on every device."}</p>
        <div class="actions"><button class="btn" id="fr-copy">Copy code</button>${navigator.share?`<button class="btn" id="fr-share">Share…</button>`:""}</div></div>
      <div class="panel"><h3 class="ol-h">Add a friend</h3>
        <form class="answer" id="fr-add"><input id="fr-code" maxlength="6" autocomplete="off" autocapitalize="characters" placeholder="Friend code" aria-label="Friend code" style="text-transform:uppercase;letter-spacing:.2em;font-weight:700"><button class="btn primary">Add</button></form>
        <p class="note" style="margin:0">You can also tap a player's name in any room to add them.</p></div>
    </div>
    <div id="fr-body"></div>
    <div class="actions"><a class="btn ghost" href="#online" style="text-decoration:none">← Play online</a></div>`;
  const msg=`Add me on Matchday Arcade ⚽ My friend code: ${SO.code}`;
  q("fr-copy").onclick=()=>{ try{ navigator.clipboard.writeText(SO.code).then(()=>toast("Friend code copied"),()=>toast(SO.code)); }catch(e){ toast(SO.code); } };
  if(q("fr-share")) q("fr-share").onclick=()=>navigator.share({title:"Matchday Arcade",text:msg,url:location.origin+location.pathname+"#friends"}).catch(()=>{});
  q("fr-add").onsubmit=e=>{ e.preventDefault(); addFriendByCode(q("fr-code").value); q("fr-code").value=""; };
  paintSocial();
}
function paintInviteFriends(){
  const el=q("inv-friends"); if(!el) return;
  const fr=friendsSorted();
  el.innerHTML=!SO.on?"":fr.length?fr.map(({u,d})=>{ const st=statusOf(d), here=d.room===S.code&&d.on;
    return `<div class="ol-brow"><span class="ol-av">${E(d.a||"⚽")}<i class="dot${st.on?" on":""}"></i></span><span class="nm">${E(d.n||"Player")}<small class="fr-st${st.on?" on":""}">${E(here?"In this room":st.txt)}</small></span>${here?"":`<button class="btn${st.on?" primary":""}" data-fi="${E(u)}">Invite</button>`}</div>`; }).join("")
    :`<p class="note" style="margin:0">No friends yet. <a href="#friends">Add friends</a> to invite them in one tap.</p>`;
  el.querySelectorAll("[data-fi]").forEach(b=>b.onclick=()=>{ inviteFriend(b.dataset.fi); b.textContent="Sent ✓"; b.disabled=true; });
}

/* ================= Player card (tap a name in the room) ================= */
function openPlayer(u){
  const p=S.players[u]; if(!p) return;
  const rel=relation(u), isMe=u===S.uid, host=S.host&&!isMe;
  const st=p.online?"In the room now":`Away · last seen ${ago(p.seen)}`;
  const o=dialog("pl-dlg",`${E(p.av)} ${E(p.name)}`,`
    <p class="note" style="margin:0">${E(st)} · ${p.pts||0} points · ${p.wins||0} wins in this room${S.meta.host===u?" · 👑 host":""}</p>
    <div class="actions">
      ${isMe?`<span class="note">That's you!</span>`:!SO.on?`<span class="note">Sign in to add friends.</span>`:rel==="friend"?`<span class="tag ok">Friends ✓</span>`:rel==="incoming"?`<button class="btn primary" data-pa="acc">Accept friend request</button>`:rel==="sent"?`<span class="tag">Request sent</span>`:`<button class="btn primary" data-pa="add">👥 Add friend</button>`}
      ${SO.on?`<a class="btn" href="#u-${E(u)}" style="text-decoration:none">👤 Profile</a>`:""}
      ${host?`<button class="btn" data-pa="host">Make host</button><button class="btn ghost" data-pa="kick">Remove from room</button>`:""}
    </div>`);
  o.querySelectorAll("[data-pa]").forEach(b=>b.onclick=async()=>{
    const a=b.dataset.pa;
    if(a==="add"){ await sendRequest(u); o.remove(); }
    else if(a==="acc"){ await acceptReq(u); o.remove(); }
    else if(a==="host"){ await S.net.set(R("meta/host"),u); sys(`👑 ${p.name} is now the host`); o.remove(); }
    else if(a==="kick"){ if(!b.dataset.sure){ b.dataset.sure="1"; b.textContent=`Remove ${p.name}?`; return; }
      await S.net.set(R(`kicked/${u}`),true); await S.net.remove(R(`players/${u}`)); sys(`${p.name} was removed from the room`); o.remove(); }
  });
}

/* ================= Career Path (built on the Who Am I? engine) ================= */
function careerClues(id){
  const p=PLAYERS[id], cp=CC.PLAYERS[id], K=COUNTRIES[p.k];
  const st=[...cp.stints].filter(s=>s.a).sort((a,b)=>a.a-b.a||a.b-b.b);
  const last=st.length?st[st.length-1]:null;
  const yr=s=>`${s.a}–${s===last&&s.b>=2025?"":String(s.b+1).slice(-2)}`;
  const out=st.slice(0,9).map(s=>`${yr(s)} · ${CC.CLUBS[s.c].name}`);
  out.push(`Nationality: ${K.flag} ${K.name}`);
  out.push((n=>`Plays as ${/^[aeiou]/.test(n)?"an":"a"} ${n}`)(POSN[p.pos]||"footballer"));
  return out;
}
function careerPool(lv,theme){
  const th=THEMES[theme]||THEMES.all;
  const ok=p=>{ const n=CC.PLAYERS[p.id].stints.filter(s=>s.a).length; return n>=3&&n<=12; };
  const pool=PLAYERS.filter(p=>p.tier<=lv&&ok(p)&&(!th.t||th.t(p)));
  return pool.length>=10?pool:PLAYERS.filter(p=>p.tier===0&&ok(p));
}
ENG.career=Object.assign({},ENG.whoami,{
  async start(set){
    const pool=careerPool(+set.level,set.theme), total=+set.rounds, used=new Set(), rounds=[];
    while(rounds.length<total){ const p=pickOne(pool); if(used.has(p.id)&&used.size<pool.length) continue; used.add(p.id); rounds.push({sx:enc(p.id),cl:careerClues(p.id)}); }
    const t=now()+3500;
    return {kind:"career",at:now(),round:0,total,rounds,clueMs:(+set.secs||7)*1000,startsAt:t,phase:"play",scores:{},res:{},players:onlineUids(),theme:set.theme||"all"};
  }
});

/* ================= World Cup Run ================= */
const WC_STAGES=[["Group stage · match 1",3],["Group stage · match 2",3],["Group stage · match 3",3],["Round of 16",4],["Quarter-final",5],["Semi-final",6],["Final",7]];
let WC_NATS=null;
function wcNations(){
  if(WC_NATS) return WC_NATS;
  const n={}; PLAYERS.forEach(p=>{ if(p.tier<=1) n[p.k]=(n[p.k]||0)+1; });
  WC_NATS=Object.keys(n).map(Number).filter(k=>n[k]>=12).sort((a,b)=>n[b]-n[a]);
  return WC_NATS;
}
function wcDraw(mine){
  const pool=wcNations().filter(k=>k!==mine), pick=(lo,hi,used)=>{ const c=pool.slice(lo,hi).filter(k=>!used.includes(k)); return pickOne(c.length?c:pool.filter(k=>!used.includes(k))); };
  const used=[];
  [[10,30],[10,30],[10,30],[6,16],[4,10],[2,6],[0,4]].forEach(([lo,hi])=>used.push(pick(lo,hi,used)));
  return used;
}
const wcPred=k=>p=>p.k===k;
const wcLabel=k=>`${COUNTRIES[k].flag} ${COUNTRIES[k].name}`;

ENG.worldcup={
  async start(set){
    const opps=wcDraw(-1), t=now()+4000;
    return {kind:"worldcup",at:now(),round:0,total:WC_STAGES.length,opps,secs:+set.secs||45,startsAt:t,endsAt:t+(+set.secs||45)*1000,phase:"play",
      players:onlineUids(),goals:{},losses:{},out:{},reach:{},res:{}};
  },
  alive(g){ return arr(g.players).filter(u=>!(g.out||{})[u]); },
  async hostTick(){
    const g=S.game;
    if(g.phase==="play"&&now()>g.endsAt+1500) await this.score();
    else if(g.phase==="results"&&now()>g.nextAt) await this.next();
  },
  async score(){
    const g=clone(S.game); if(g.phase!=="play") return;
    const r=g.round, need=WC_STAGES[r][1], ans=S.answers[r]||{}, res={};
    g.goals=g.goals||{}; g.losses=g.losses||{}; g.out=g.out||{}; g.reach=g.reach||{};
    this.alive(g).forEach(u=>{
      const n=arr(ans[u]).length, won=n>=need; g.goals[u]=(g.goals[u]||0)+n;
      if(won) g.reach[u]=r+1;
      else if(r<3){ g.losses[u]=(g.losses[u]||0)+1; if(g.losses[u]>=2) g.out[u]=1; else g.reach[u]=r+1; }
      else g.out[u]=1;
      res[u]={n,won};
    });
    // after the group stage, anyone who lost 2 of 3 is already out
    g.res=g.res||{}; g.res["r"+r]=res; g.phase="results"; g.nextAt=now()+12000;
    await setGame(g);
    const opp=wcLabel(g.opps[r]), pass=Object.values(res).filter(x=>x.won).length;
    sys(`🏟️ ${WC_STAGES[r][0]} vs ${opp}: ${pass}/${Object.keys(res).length} through`);
  },
  async next(){
    const g=clone(S.game); if(g.phase!=="results") return;
    const alive=this.alive(g);
    if(g.round+1>=g.total||!alive.length){
      g.phase="over"; if(g.round+1>=g.total) alive.forEach(u=>g.reach[u]=7);
      await setGame(g);
      const champs=g.round+1>=g.total?alive:[];
      if(champs.length){ await award(champs,3,true); sys(`🏆 World Cup winner${champs.length>1?"s":""}: ${champs.map(pname).join(" & ")}!`); }
      else sys(`🏟️ Nobody lifted the trophy this time`);
      return;
    }
    g.round++; g.phase="play"; g.startsAt=now()+4000; g.endsAt=g.startsAt+g.secs*1000; delete g.nextAt; await setGame(g);
  },
  mine(g){ const k=`arc-wc-${S.code}-${g.at}-${g.round}`; if(this._k!==k){ this._k=k; this._l=ss.get(k,[]); } return this._l; },
  submit(v){
    const g=S.game, k=g.opps[g.round], fb=q("wc-fb"), list=this.mine(g);
    if(now()<g.startsAt||now()>g.endsAt||(g.out||{})[S.uid]) return;
    const r=resolve(v,wcPred(k));
    if(!r){ fb.className="feedback err"; fb.textContent=`No player called “${v}” in the database.`; SFX.play("bad"); return; }
    if(!r.ok){ fb.className="feedback err"; fb.textContent=`${r.p.base} isn't from ${COUNTRIES[k].name}.`; SFX.play("bad"); return; }
    if(list.includes(r.p.id)){ fb.className="feedback err"; fb.textContent=`${r.p.base} is already on your team sheet.`; return; }
    list.push(r.p.id); ss.set(this._k,list); S.net.set(R(`answers/${g.round}/${S.uid}`),list); track("names");
    fb.className="feedback ok"; fb.textContent=`⚽ Goal! ${r.p.base}`; SFX.play("ok"); this.paint(g);
  },
  paint(g){
    const list=this.mine(g), need=WC_STAGES[g.round][1], me=q("wc-score");
    if(me) me.innerHTML=`<span>${E(S.profile.av)} You</span><b>${list.length} – ${need-1}</b><span>${wcLabel(g.opps[g.round])}</span>`;
    const t=q("wc-mine"); if(t) t.innerHTML=list.slice().reverse().map(id=>`<span class="tag ok">${E(PLAYERS[id].base)}</span>`).join("");
  },
  render(st){
    const g=S.game, out=g.out||{};
    if(g.phase==="over"){
      if(skel(st,`wc-over-${g.at}`,`<h3 class="view-title" style="font-size:34px">Full time</h3><div id="wc-stand"></div><div id="wc-end"></div>`)){
        const ord=this.order(g);
        q("wc-stand").innerHTML=`<div class="standings">${ord.map(u=>`<div><span>${E(pav(u))} ${E(pname(u))}</span><b>${(g.reach||{})[u]>=7?"🏆":E(this.stageName(g,u))} · ${(g.goals||{})[u]||0}⚽</b></div>`).join("")}</div>`;
        q("wc-end").innerHTML=endButtons(); bindEnd(st);
        if((g.reach||{})[S.uid]>=7){ SFX.play("win"); confetti(); }
      }
      return;
    }
    const r=g.round, k=g.opps[r], need=WC_STAGES[r][1];
    if(g.phase==="results"){
      if(skel(st,`wc-res-${g.startsAt}`,`<div class="prompt"><span class="who">World Cup Run · ${E(WC_STAGES[r][0])} · result</span><span class="cat">vs ${E(wcLabel(k))} · ${need} goals to win</span></div><div id="wc-res"></div><div class="actions">${S.host?`<button class="btn primary" id="wc-next">${r+1>=g.total||!this.alive(g).length?"Final whistle":"Next match"}</button>`:""}<span class="note" id="wc-auto"></span></div>`)){
        const res=(g.res||{})["r"+r]||{}, ans=S.answers[r]||{};
        q("wc-res").innerHTML=Object.keys(res).map(u=>`<div class="ol-resrow"><div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${res[u].won?"✅ through":out[u]?"❌ knocked out":"⚠️ lost (one more loss and you're out)"}</span><b class="pts">${res[u].n}–${need-1}</b></div><div class="tally">${arr(ans[u]).map(id=>`<span class="tag">${E(PLAYERS[id].base)}</span>`).join("")}</div></div>`).join("");
        if(q("wc-next")) q("wc-next").onclick=()=>Host.run(()=>this.next());
      }
      return;
    }
    const playing=arr(g.players).includes(S.uid)&&!out[S.uid];
    if(skel(st,`wc-play-${g.startsAt}`,`<div class="prompt"><span class="who">World Cup Run · ${E(WC_STAGES[r][0])}</span><span class="cat">Name ${E(COUNTRIES[k].name)} players · ${need} to win</span></div>
        <div class="wc-score" id="wc-score"></div>
        <div class="ol-count" id="wc-count"></div>
        ${clockHTML("wc-clock",g.endsAt,g.secs,true)}
        ${playing?`<form class="answer" id="wc-form"><input id="wc-in" autocomplete="off" spellcheck="false" placeholder="A ${E(COUNTRIES[k].name)} player…" aria-label="Player name"><button class="btn primary">Shoot</button></form>`:`<div class="ol-note">${out[S.uid]?"You're knocked out. Watch the others and cheer them on!":"You joined mid-tournament. You'll play the next one."}</div>`}
        <div class="feedback" id="wc-fb" aria-live="polite"></div><div class="tally" id="wc-mine"></div>
        <div class="section-label"><span>Live</span><span>Group stage: 2 losses and you're out · knockouts: one loss</span></div><div class="ol-board" id="wc-live"></div>`)){
      if(q("wc-form")) q("wc-form").onsubmit=e=>{ e.preventDefault(); const v=q("wc-in").value; q("wc-in").value=""; if(v.trim()) this.submit(v); };
      this.paint(g); this.clientTick();
    }
    const ans=S.answers[r]||{};
    q("wc-live").innerHTML=arr(g.players).map(u=>`<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${out[u]?"out":`${arr(ans[u]).length} goal${arr(ans[u]).length===1?"":"s"}`}</span><b class="pts">${(g.goals||{})[u]||0}</b></div>`).join("");
  },
  stageName(g,u){ const r=(g.reach||{})[u]||0; return ["Group stage","Group stage","Group stage","Round of 16","Quarter-finals","Semi-finals","Final","Champion"][Math.min(r,7)]; },
  order(g){ const re=g.reach||{}, go=g.goals||{}; return arr(g.players).slice().sort((a,b)=>(re[b]||0)-(re[a]||0)||(go[b]||0)-(go[a]||0)); },
  clientTick(){
    const g=S.game; if(!g||g.kind!=="worldcup") return;
    if(g.phase==="results"){ const a=q("wc-auto"); if(a) a.textContent=`Next match in ${Math.max(0,Math.ceil((g.nextAt-now())/1000))}s`; return; }
    if(g.phase!=="play") return;
    const inp=q("wc-in"), cnt=q("wc-count"); if(!cnt) return; const t=now();
    if(t<g.startsAt){ const s=Math.ceil((g.startsAt-t)/1000); if(cnt.textContent!==String(s)){ cnt.textContent=String(s); SFX.play("tick"); } if(inp) inp.disabled=true; }
    else if(t<=g.endsAt){ if(cnt.textContent){ cnt.textContent=""; SFX.play("go"); } if(inp&&inp.disabled){ inp.disabled=false; inp.focus(); } }
    else if(inp&&!inp.disabled){ inp.disabled=true; cnt.textContent="Full time!"; }
  }
};

/* World Cup Run on your own */
const WCSolo={
  open(){
    const main=q("ol-main"); S.view="worldcup";
    const cfg=ls.get("arc-wc",{nat:countryIdx("Tunisia"),secs:45});
    const nats=COUNTRIES.map((c,k)=>[k,c]).filter(([k])=>PLAYERS.some(p=>p.k===k&&p.tier<=1)).sort((a,b)=>a[1].name.localeCompare(b[1].name));
    const best=ls.get("arc-wc-best",null);
    main.innerHTML=`<h2 class="view-title">World Cup Run</h2>
      <p class="lede">Take your country through a World Cup. In every match you name players from the opposing nation before the final whistle: each name is a goal. Score enough to beat them. Win 2 of 3 group games, then it's knockout all the way to the final.</p>
      <div class="panel" id="wcs-setup">
        <div class="field"><span>Your team</span><select id="wcs-nat" class="ol-text" aria-label="Your team">${nats.map(([k,c])=>`<option value="${k}">${c.flag} ${E(c.name)}</option>`).join("")}</select></div>
        <div class="field"><span>Match length</span><div class="seg" id="wcs-secs">${[[30,"30s"],[45,"45s"],[60,"60s"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${v===cfg.secs}">${l}</button>`).join("")}</div></div>
        <button class="btn primary go" id="wcs-go">Kick off</button>
        ${best?`<p class="note" style="margin:0">Best run: ${E(best.stage)} with ${best.goals} goals</p>`:""}
      </div>
      <p class="note">Playing with friends? Choose <b>World Cup Run</b> in an online room.</p>`;
    if(cfg.nat>=0) q("wcs-nat").value=String(cfg.nat);
    q("wcs-secs").querySelectorAll("button").forEach(b=>b.onclick=()=>{ q("wcs-secs").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true"); cfg.secs=+b.dataset.v; });
    q("wcs-go").onclick=()=>{ cfg.nat=+q("wcs-nat").value; ls.set("arc-wc",cfg); this.start(cfg); };
  },
  start(cfg){ this.st={nat:cfg.nat,secs:cfg.secs,opps:wcDraw(cfg.nat),r:0,goals:0,losses:0,log:[]}; this.match(); },
  match(){
    const st=this.st, r=st.r, k=st.opps[r], need=WC_STAGES[r][1], me=COUNTRIES[st.nat];
    st.list=[];
    q("ol-main").innerHTML=`<h2 class="view-title">World Cup Run</h2>
      <div class="prompt"><span class="who">${E(WC_STAGES[r][0])}</span><span class="cat">Name ${E(COUNTRIES[k].name)} players · ${need} to win</span></div>
      <div class="wc-score" id="wcs-score"></div>
      <div class="ol-count" id="wcs-count">3</div>
      <div class="clock" id="wcs-clock"><b id="wcs-secs">${st.secs}</b><span class="bar"><i id="wcs-bar"></i></span></div>
      <form class="answer" id="wcs-form"><input id="wcs-in" autocomplete="off" spellcheck="false" placeholder="A ${E(COUNTRIES[k].name)} player…" aria-label="Player name" disabled><button class="btn primary">Shoot</button></form>
      <div class="feedback" id="wcs-fb" aria-live="polite"></div><div class="tally" id="wcs-mine"></div>`;
    const paint=()=>{ q("wcs-score").innerHTML=`<span>${me.flag} ${E(me.name)}</span><b>${st.list.length} – ${need-1}</b><span>${wcLabel(k)}</span>`;
      q("wcs-mine").innerHTML=st.list.slice().reverse().map(id=>`<span class="tag ok">${E(PLAYERS[id].base)}</span>`).join(""); };
    paint();
    q("wcs-form").onsubmit=e=>{ e.preventDefault(); const v=q("wcs-in").value; q("wcs-in").value=""; if(!v.trim()) return;
      const fb=q("wcs-fb"), r2=resolve(v,wcPred(k));
      if(!r2){ fb.className="feedback err"; fb.textContent=`No player called “${v}” in the database.`; SFX.play("bad"); return; }
      if(!r2.ok){ fb.className="feedback err"; fb.textContent=`${r2.p.base} isn't from ${COUNTRIES[k].name}.`; SFX.play("bad"); return; }
      if(st.list.includes(r2.p.id)){ fb.className="feedback err"; fb.textContent=`${r2.p.base} is already on your team sheet.`; return; }
      st.list.push(r2.p.id); fb.className="feedback ok"; fb.textContent=`⚽ Goal! ${r2.p.base}`; SFX.play("ok"); paint(); track("names"); };
    let c=3; const cd=setInterval(()=>{ c--; if(c>0){ q("wcs-count").textContent=c; SFX.play("tick"); return; } clearInterval(cd); q("wcs-count").textContent=""; SFX.play("go");
      q("wcs-in").disabled=false; q("wcs-in").focus();
      const end=Date.now()+st.secs*1000; this.iv=setInterval(()=>{ const left=Math.max(0,(end-Date.now())/1000); if(!q("wcs-secs")){ clearInterval(this.iv); return; }
        q("wcs-secs").textContent=Math.ceil(left); q("wcs-bar").style.width=(100*left/st.secs)+"%"; q("wcs-clock").classList.toggle("low",left<=5);
        if(left<=0){ clearInterval(this.iv); this.fullTime(); } },window.ECO&&ECO.active?250:100); },1000);
  },
  fullTime(){
    const st=this.st, r=st.r, k=st.opps[r], need=WC_STAGES[r][1], n=st.list.length, won=n>=need;
    st.goals+=n; st.log.push({k,n,need,won});
    let over=false, champion=false;
    if(!won){ if(r<3){ st.losses++; if(st.losses>=2) over=true; } else over=true; }
    if(!over&&r===WC_STAGES.length-1) { over=true; champion=true; }
    const stage=champion?"🏆 World champion":over?`Out in the ${r<3?"group stage":WC_STAGES[r][0]}`:"";
    SFX.play(won?"win":"bad"); if(champion) confetti();
    if(champion) track("wcwin"); if(r>=4&&won||champion) track("wcqf");
    if(over){ const b=ls.get("arc-wc-best",null), rank=champion?8:r; if(!b||rank>b.rank||(rank===b.rank&&st.goals>b.goals)) ls.set("arc-wc-best",{rank,stage:champion?"World champion":(r<3?"Group stage":WC_STAGES[r][0]),goals:st.goals}); }
    q("ol-main").innerHTML=`<h2 class="view-title">World Cup Run</h2>
      <div class="prompt"><span class="who">${E(WC_STAGES[r][0])} · full time</span><span class="cat">${COUNTRIES[st.nat].flag} ${n} – ${need-1} ${wcLabel(k)}</span></div>
      <div class="panel"><p style="margin:0;font-size:18px"><b>${won?"✅ You win!":r<3&&!over?"⚠️ Defeat. One more loss in the group and you're out.":"❌ Defeat."}</b> ${stage?`<br>${E(stage)} · ${st.goals} goals in total`:""}</p>
        <div class="tally">${st.list.map(id=>`<span class="tag ok">${E(PLAYERS[id].base)}</span>`).join("")||`<span class="note">No goals this match</span>`}</div>
        <div class="field"><span>Your run</span><div class="tally">${st.log.map((m,i)=>`<span class="tag${m.won?" ok":""}">${E(WC_STAGES[i][0].replace("Group stage · ",""))}: ${m.n}–${m.need-1} ${COUNTRIES[m.k].flag}</span>`).join("")}</div></div>
        <div class="actions">${over?`<button class="btn primary" id="wcs-again">Play again</button><button class="btn ghost" id="wcs-set">Change team</button>`:`<button class="btn primary" id="wcs-next">Next: ${E(WC_STAGES[r+1][0])} vs ${E(wcLabel(st.opps[r+1]))}</button>`}</div></div>`;
    if(over){ q("wcs-again").onclick=()=>this.start(st); q("wcs-set").onclick=()=>this.open(); }
    else q("wcs-next").onclick=()=>{ st.r++; this.match(); };
  }
};

/* ================= Progression: challenges, stats, Elo, profiles ================= */
const DIVS=[[0,"Bronze","🥉"],[1100,"Silver","🥈"],[1300,"Gold","🥇"],[1500,"Platinum","💠"],[1700,"Legend","👑"]];
const division=e=>{ e=e||1000; let d=DIVS[0]; DIVS.forEach(x=>{ if(e>=x[0]) d=x; }); return {name:d[1],icon:d[2]}; };
const level=xp=>Math.floor(Math.sqrt((xp||0)/50))+1;
const dayKey=(d=new Date())=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
function weekKey(d=new Date()){ const t=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())); const day=t.getUTCDay()||7; t.setUTCDate(t.getUTCDate()+4-day); const y=new Date(Date.UTC(t.getUTCFullYear(),0,1)); return t.getUTCFullYear()+"-W"+String(Math.ceil(((t-y)/864e5+1)/7)).padStart(2,"0"); }
const seedPick=(list,n,seed)=>{ const a=list.slice(); let h=0; for(const ch of seed) h=(h*31+ch.charCodeAt(0))>>>0; for(let i=a.length-1;i>0;i--){ h=(h*1103515245+12345)>>>0; const j=h%(i+1); [a[i],a[j]]=[a[j],a[i]]; } return a.slice(0,n); };
const CH_DAILY=[
  {id:"play2",t:"Play 2 online games",ev:"play",need:2},
  {id:"win1",t:"Win an online game",ev:"win",need:1},
  {id:"names10",t:"Name 10 players in 30 Seconds, Letter Rush or World Cup Run",ev:"names",need:10},
  {id:"daily",t:"Solve today's Daily match in Guess the Player",ev:"daily",need:1},
  {id:"daily6",t:"Solve the Daily match in 6 guesses or fewer",ev:"daily6",need:1},
  {id:"early",t:"Name a Who Am I? or Career Path player by clue 3",ev:"early",need:1},
  {id:"linkup",t:"Play a game of Link Up",ev:"play:linkup",need:1},
  {id:"chain5",t:"Add 5 names in Name Chain",ev:"chain",need:5},
  {id:"invite",t:"Invite a friend to a room",ev:"invite",need:1},
  {id:"wcqf",t:"Reach the World Cup quarter-finals",ev:"wcqf",need:1},
];
const CH_WEEKLY=[
  {id:"w-play10",t:"Play 10 online games",ev:"play",need:10},
  {id:"w-win5",t:"Win 5 online games",ev:"win",need:5},
  {id:"w-names60",t:"Name 60 players in timed games",ev:"names",need:60},
  {id:"w-daily5",t:"Solve the Daily match on 5 days",ev:"daily",need:5},
  {id:"w-wc",t:"Win the World Cup (solo or online)",ev:"wcwin",need:1},
  {id:"w-tour",t:"Win a tournament",ev:"tourwin",need:1},
  {id:"w-friend",t:"Make a new friend",ev:"friend",need:1},
  {id:"w-early5",t:"Name 5 mystery players by clue 3",ev:"early",need:5},
];
function chState(){
  const d=dayKey(), w=weekKey(); const st=ls.get("arc-ch",{});
  if(!st.d||st.d.key!==d){ const y=dayKey(new Date(Date.now()-864e5)); if(!(st.d&&st.d.key===y&&st.d.all)&&!(st.d&&st.d.key===d)) st.streak=0; st.d={key:d,prog:{},done:{}}; }
  if(!st.w||st.w.key!==w) st.w={key:w,prog:{},done:{}};
  return st;
}
const CH_DAILY_SEL=k=>seedPick(CH_DAILY,3,"d"+k);
const CH_WEEKLY_SEL=k=>seedPick(CH_WEEKLY,3,"w"+k);
/* for the home screen: today's challenge progress */
window.ARC_CH=()=>{ const st=chState(), l=CH_DAILY_SEL(st.d.key); return {done:l.filter(c=>st.d.done[c.id]).length,total:l.length,streak:st.streak||0}; };
function track(ev,data){
  const st=chState(); let gained=0;
  const bump=(slot,list,xp)=>list.forEach(c=>{ if(slot.done[c.id]) return; const hit=c.ev===ev||(c.ev==="play:linkup"&&ev==="play"&&data&&data.kind==="linkup");
    if(!hit) return; slot.prog[c.id]=(slot.prog[c.id]||0)+((data&&data.n)||1);
    if(slot.prog[c.id]>=c.need){ slot.done[c.id]=Date.now(); gained+=xp; toast(`✅ Challenge complete: ${c.t} (+${xp} XP)`); haptic("win"); } });
  bump(st.d,CH_DAILY_SEL(st.d.key),50); bump(st.w,CH_WEEKLY_SEL(st.w.key),150);
  if(CH_DAILY_SEL(st.d.key).every(c=>st.d.done[c.id])&&!st.d.all){ st.d.all=1; st.streak=(st.streak||0)+1; gained+=50; toast(`🔥 All daily challenges done! Streak: ${st.streak} day${st.streak>1?"s":""}`); }
  ls.set("arc-ch",st); window.dispatchEvent(new Event("arc-ch"));
  if(gained) addStats({xp:gained,chStreak:st.streak||0});
  if(S.view==="challenges") renderChallenges();
}
/* stats live in users/{uid}/st and are only written by their owner */
function addStats(o){
  if(!SO.on||!S.uid) { const pend=ls.get("arc-st-pend",{}); for(const k in o){ if(typeof o[k]==="number"&&k!=="chStreak") pend[k]=(pend[k]||0)+o[k]; else pend[k]=o[k]; } ls.set("arc-st-pend",pend); return; }
  S.net.tx(`users/${S.uid}/st`,cur=>{ cur=cur||{}; for(const k in o){
      if(k==="gp"||k==="gw"){ cur[k]=cur[k]||{}; for(const g in o[k]) cur[k][g]=(cur[k][g]||0)+o[k][g]; }
      else if(k==="elo") cur.elo=Math.max(100,Math.round((cur.elo||1000)+o.elo));
      else if(k==="chStreak"||k==="best1") cur[k]=Math.max(cur[k]||0,o[k]);
      else if(typeof o[k]==="number") cur[k]=(cur[k]||0)+o[k];
      else cur[k]=o[k]; }
    return cur; }).catch(()=>{});
}
function flushPendingStats(){ const p=ls.get("arc-st-pend",null); if(p&&SO.on){ ls.set("arc-st-pend",null); addStats(p); } }
/* Elo: computed by the host when a ranked game ends; each player applies their own change */
async function computeElo(g){
  if(!S.meta||S.meta.ranked===false) return null;
  const humans=participants(g).filter(u=>S.players[u]); if(humans.length<2) return null;
  const order=g.draw?[]:ranking(g).filter(u=>humans.includes(u));
  const place=u=>{ const i=order.indexOf(u); return i<0?order.length:i; };
  const R={}; for(const u of humans){ const st=await S.net.get(`users/${u}/st`).catch(()=>null); R[u]=(st&&st.elo)||1000; }
  const K=32, d={}; humans.forEach(u=>d[u]=0);
  for(let i=0;i<humans.length;i++) for(let j=i+1;j<humans.length;j++){
    const a=humans[i], b=humans[j], Ea=1/(1+Math.pow(10,(R[b]-R[a])/400));
    const Sa=place(a)<place(b)?1:place(a)>place(b)?0:.5;
    d[a]+=K*(Sa-Ea)/(humans.length-1); d[b]+=K*((1-Sa)-(1-Ea))/(humans.length-1);
  }
  Object.keys(d).forEach(u=>d[u]=Math.round(d[u]));
  return d;
}
function recordResult(g){
  if(!g||g.phase!=="over"||!participants(g).includes(S.uid)) return;
  const key=`arc-res-${S.uid}-${S.code}-${g.at}`; if(ls.get(key,false)) return; ls.set(key,true);
  const order=ranking(g), team=g.kind==="close"&&g.mode==="coop";
  const won=!g.draw&&(team?!!g.winner:order[0]===S.uid);
  const o={games:1,wins:won?1:0,gp:{[g.kind]:1},gw:won?{[g.kind]:1}:{},xp:10+(won?20:0),last:now()};
  if(g.kind==="worldcup"&&(g.reach||{})[S.uid]>=7){ o.wcWin=1; track("wcwin"); }
  if(g.kind==="worldcup"&&(g.reach||{})[S.uid]>=5) track("wcqf");
  if(g.kind==="close"&&g.winner===S.uid&&(S.progress[S.uid]||{}).g===1) o.oneGuess=1;
  addStats(o); track("play",{kind:g.kind}); if(won) track("win",{kind:g.kind});
}
function applyElo(g){
  const d=g&&g.elo&&g.elo[S.uid]; if(d==null) return;
  const key=`arc-elo-${S.uid}-${S.code}-${g.at}`; if(ls.get(key,false)) return; ls.set(key,true);
  addStats({elo:d}); if(d) toast(`${d>0?"📈":"📉"} Rating ${d>0?"+":""}${d}`);
}
const BADGES=[
  {id:"first",i:"⚽",t:"First win",d:"Win an online game",ok:s=>(s.wins||0)>=1},
  {id:"w10",i:"🔟",t:"Ten wins",d:"Win 10 online games",ok:s=>(s.wins||0)>=10},
  {id:"w50",i:"🏅",t:"Fifty wins",d:"Win 50 online games",ok:s=>(s.wins||0)>=50},
  {id:"g25",i:"🎮",t:"Regular",d:"Play 25 online games",ok:s=>(s.games||0)>=25},
  {id:"gold",i:"🥇",t:"Gold division",d:"Reach a 1300 rating",ok:s=>(s.elo||1000)>=1300},
  {id:"legend",i:"👑",t:"Legend",d:"Reach a 1700 rating",ok:s=>(s.elo||1000)>=1700},
  {id:"champ",i:"🏆",t:"Champion",d:"Win a tournament",ok:s=>(s.tour||0)>=1},
  {id:"wc",i:"🌍",t:"World champion",d:"Win an online World Cup Run",ok:s=>(s.wcWin||0)>=1},
  {id:"sniper",i:"🎯",t:"Sniper",d:"Find the secret player with your first guess",ok:s=>(s.oneGuess||0)>=1},
  {id:"streak",i:"🔥",t:"On fire",d:"Finish all daily challenges 5 days in a row",ok:s=>(s.chStreak||0)>=5},
  {id:"allround",i:"🧩",t:"All-rounder",d:"Win 4 different online games",ok:s=>Object.keys(s.gw||{}).length>=4},
  {id:"lvl10",i:"⭐",t:"Level 10",d:"Earn 4,050 XP",ok:s=>level(s.xp)>=10},
];
const GNAME=k=>(GAMES[k]||{}).name||k;
async function renderProfile(uid){
  S.view="profile"; stopPub();
  const main=q("ol-main"); main.innerHTML=`<p class="note">Loading profile…</p>`;
  const mine=uid===S.uid;
  const u=await S.net.get(`users/${uid}`).catch(()=>null)||{};
  const s=u.st||{}, div=division(s.elo), lv=level(s.xp), next=Math.pow(lv,2)*50, prev=Math.pow(lv-1,2)*50;
  const stt=statusOf(u), rel=mine?"me":relation(uid);
  const games=Object.keys(GAMES).filter(k=>(s.gp||{})[k]);
  main.innerHTML=`<div class="pf-head"><span class="ol-av pf-av">${E(u.a||"⚽")}<i class="dot${stt.on?" on":""}"></i></span>
      <div class="pf-id"><h2 class="view-title" style="font-size:clamp(28px,7vw,40px)">${E(u.n||"Player")}</h2><span class="fr-st${stt.on?" on":""}">${E(stt.txt)}</span></div></div>
    <div class="pf-tiles">
      <div class="pf-tile"><b>${div.icon} ${s.elo||1000}</b><span>${div.name} rating</span></div>
      <div class="pf-tile"><b>Lv ${lv}</b><span>${s.xp||0} XP</span><i class="pf-bar"><i style="width:${Math.min(100,100*((s.xp||0)-prev)/Math.max(1,next-prev))}%"></i></i></div>
      <div class="pf-tile"><b>${s.wins||0}/${s.games||0}</b><span>wins · ${s.games?Math.round(100*(s.wins||0)/s.games):0}% win rate</span></div>
      <div class="pf-tile"><b>🔥 ${s.chStreak||0}</b><span>best challenge streak</span></div>
    </div>
    ${mine?`<div class="actions"><a class="btn" href="#challenges" style="text-decoration:none">🎯 Daily & weekly challenges</a><a class="btn" href="#friends" style="text-decoration:none">👥 Friends</a></div>`
      :rel==="friend"?`<div class="actions"><span class="tag ok">Friends ✓</span>${S.code?`<button class="btn primary" id="pf-inv">Invite to my room</button>`:""}${u.on&&u.room&&u.room!==S.code?`<a class="btn" href="#join-${E(u.room)}" style="text-decoration:none">Join their room</a>`:""}</div>`
      :rel==="sent"?`<div class="actions"><span class="tag">Friend request sent</span></div>`:SO.on?`<div class="actions"><button class="btn primary" id="pf-add">👥 Add friend</button></div>`:""}
    <div class="panel"><h3 class="ol-h">Badges</h3><div class="pf-badges">${BADGES.map(b=>{ const ok=b.ok(s); return `<div class="pf-badge${ok?" on":""}" title="${E(b.d)}"><span>${b.i}</span><b>${E(b.t)}</b><small>${E(b.d)}</small></div>`; }).join("")}</div></div>
    <div class="panel"><h3 class="ol-h">Games</h3>${games.length?games.map(k=>{ const p=s.gp[k]||0, w=(s.gw||{})[k]||0; return `<div class="ol-brow"><span class="nm tr">${E(GNAME(k))}</span><span class="st">${w} win${w===1?"":"s"} · ${p} played</span><b class="pts">${Math.round(100*w/p)}%</b></div>`; }).join(""):`<p class="note" style="margin:0">No online games yet.</p>`}</div>
    <div class="actions"><a class="btn ghost" href="#online" style="text-decoration:none">← Play online</a></div>`;
  if(q("pf-add")) q("pf-add").onclick=async()=>{ await sendRequest(uid); renderProfile(uid); };
  if(q("pf-inv")) q("pf-inv").onclick=()=>inviteFriend(uid);
}
function renderChallenges(){
  S.view="challenges"; const main=q("ol-main"); const st=chState();
  const row=(c,slot,xp)=>{ const p=Math.min(c.need,slot.prog[c.id]||0), done=!!slot.done[c.id];
    return `<div class="ch-row${done?" done":""}"><span class="ch-i">${done?"✅":"🎯"}</span><span class="nm tr">${E(c.t)}<i class="pf-bar"><i style="width:${100*p/c.need}%"></i></i></span><span class="st">${p}/${c.need}</span><b class="pts">+${xp}</b></div>`; };
  const ends=()=>{ const n=new Date(), m=new Date(n); m.setHours(24,0,0,0); const h=Math.floor((m-n)/36e5), mi=Math.floor((m-n)%36e5/6e4); return `${h}h ${mi}m`; };
  main.innerHTML=`<h2 class="view-title">Challenges</h2>
    <p class="lede">New daily challenges every day, new weekly ones every Monday. Finish them for XP. Clear all three daily challenges to grow your streak (🔥 ${st.streak||0} day${st.streak===1?"":"s"}).</p>
    <div class="panel"><div class="section-label"><span>Today</span><span>new in ${ends()}</span></div>${CH_DAILY_SEL(st.d.key).map(c=>row(c,st.d,50)).join("")}</div>
    <div class="panel"><div class="section-label"><span>This week</span><span>${E(st.w.key)}</span></div>${CH_WEEKLY_SEL(st.w.key).map(c=>row(c,st.w,150)).join("")}</div>
    <p class="note">Online challenges count when you're signed in to Play online. Progress is saved on this device.</p>
    <div class="actions"><a class="btn ghost" href="#online" style="text-decoration:none">Play online</a><a class="btn ghost" href="#close" style="text-decoration:none">Today's Daily match</a></div>`;
}

/* ================= Notifications ================= */
const PUSH={
  supported:()=>"Notification" in window&&"serviceWorker" in navigator,
  on:()=>ls.get("arc-push",false)&&"Notification" in window&&Notification.permission==="granted"
};
const tokKey=t=>{ let h=0; for(let i=0;i<t.length;i++) h=(h*31+t.charCodeAt(i))>>>0; return "t"+h.toString(36)+t.length; };
async function enablePush(){
  if(!PUSH.supported()) return toast(isIOS()?"On iPhone: add Matchday to your Home Screen first, open it from there, then turn on notifications.":"This browser can't show notifications.");
  let perm=Notification.permission; if(perm==="default") perm=await Notification.requestPermission();
  if(perm!=="granted") return toast("Notifications are blocked. Allow them for this site in your browser settings.");
  ls.set("arc-push",true); toast("🔔 Notifications on"); haptic("ok");
  await registerPushToken();
  paintPushSetting();
}
function disablePush(){ ls.set("arc-push",false); toast("🔕 Notifications off"); paintPushSetting(); if(S.uid&&S.net&&S.net.kind==="firebase") S.net.remove(`tokens/${S.uid}`).catch(()=>{}); }
/* lets the server reach this device when the site is closed (needs the VAPID key and the Cloud Functions in /functions) */
async function registerPushToken(){
  try{
    if(!PUSH.on()||!window.FIREBASE_VAPID_KEY||!S.net||S.net.kind!=="firebase"||!S.uid||!("PushManager" in window)) return;
    if(!firebase.messaging) await loadScript(SDK+"firebase-messaging-compat.js");
    const reg=await navigator.serviceWorker.ready;
    const tok=await firebase.messaging().getToken({vapidKey:window.FIREBASE_VAPID_KEY,serviceWorkerRegistration:reg});
    if(tok) await S.net.set(`tokens/${S.uid}/${tokKey(tok)}`,{t:tok,ts:now(),lang:(window.I18N&&I18N.lang)||"en"});
  }catch(e){ console.warn("push token",e); }
}
/* shows a system notification while the site is open in the background */
function notify(text){
  if(!PUSH.on()||!document.hidden) return;
  const body=String(text).replace(/^\S+\s/,""), title="Matchday Arcade";
  const tt=window.I18N?I18N.t(String(text)):text;
  navigator.serviceWorker.ready.then(r=>r.showNotification(title,{body:tt,icon:"icons/icon-192.png",badge:"icons/icon-192.png",tag:"arc-"+location.hash,renotify:true,data:{url:location.pathname+location.hash}})).catch(()=>{});
}
function paintPushSetting(){
  const w=q("set-push"); if(!w) return;
  if(!PUSH.supported()){ w.innerHTML=`<span>Notifications</span><p class="note" style="margin:0">${isIOS()?"On iPhone, notifications work once Matchday is added to your Home Screen (iOS 16.4+).":"Not supported in this browser."}</p>`; return; }
  const on=PUSH.on();
  w.innerHTML=`<span>Notifications</span><div class="actions" style="margin:0">${on?`<span class="tag ok">🔔 On</span><button class="btn ghost" id="set-pushoff">Turn off</button>`:`<button class="btn primary" id="set-pushon">🔔 Turn on notifications</button>`}</div>
    <p class="note" style="margin:0">Invites, friend requests, your turn and new messages${window.FIREBASE_VAPID_KEY?", plus a reminder for the Daily match":""}.${window.FIREBASE_VAPID_KEY?"":" Works while Matchday is open in the background."}</p>`;
  if(q("set-pushon")) q("set-pushon").onclick=enablePush;
  if(q("set-pushoff")) q("set-pushoff").onclick=disablePush;
}


/* ================= Team Combo =================
   Each round some players (in turn) pick clubs; then everyone names ONE player.
   A player scores 1 point per combo club he played for, and double if he played for all of them. */
function clubSearch(inputEl,sugEl,onPick,isTaken){
  let idx=0,list=[];
  const find=v=>{ const t=norm(v.trim()); if(!t) return [];
    const out=[]; CLUBS.forEach((c,i)=>{ const n=norm(c.name); const at=n.indexOf(t); if(at<0) return; out.push([i,(at===0?0:1),-clubFame[i]]); });
    return out.sort((a,b)=>a[1]-b[1]||a[2]-b[2]).slice(0,8).map(x=>x[0]); };
  const pick=c=>{ inputEl.value=""; sugEl.hidden=true; idx=0; onPick(c); };
  const paint=()=>{ const v=inputEl.value; list=find(v); if(!v.trim()){ sugEl.hidden=true; return; }
    sugEl.innerHTML=list.length?list.map((c,i)=>`<button type="button" class="sug" aria-selected="${i===idx}" data-i="${i}"><span class="n">${E(CLUBS[c].name)}</span><span class="d">${isTaken(c)?"Taken":E(CLUBS[c].k>=0?COUNTRIES[CLUBS[c].k].flag+" "+COUNTRIES[CLUBS[c].k].name:"")}</span></button>`).join(""):`<div class="sug none">No club called “${E(v)}”</div>`;
    sugEl.hidden=false; sugEl.querySelectorAll("[data-i]").forEach(b=>b.onmousedown=e=>{ e.preventDefault(); pick(list[+b.dataset.i]); }); };
  inputEl.oninput=()=>{ idx=0; paint(); };
  inputEl.onkeydown=e=>{ if(e.key==="ArrowDown"){ e.preventDefault(); idx=Math.min(idx+1,list.length-1); paint(); } else if(e.key==="ArrowUp"){ e.preventDefault(); idx=Math.max(0,idx-1); paint(); }
    else if(e.key==="Enter"){ e.preventDefault(); if(list[idx]!=null) pick(list[idx]); } else if(e.key==="Escape") sugEl.hidden=true; };
  inputEl.onblur=()=>setTimeout(()=>{ sugEl.hidden=true; },150);
}
const comboCover=(id,combo)=>combo.filter(c=>PLAYERS[id].clubs.has(c)).length;
const comboPts=(m,k)=>m===0?0:(m===k&&k>=2?2*k:m);
const clubChip=c=>`<span class="combo-club"><i>${CLUBS[c].k>=0?COUNTRIES[CLUBS[c].k].flag:"⚽"}</i>${E(CLUBS[c].name)}</span>`;
/* clubs with plenty of shared players, used when a picker runs out of time */
function comboFill(combo){
  const pool=BIG_CLUBS.filter(c=>!combo.includes(c));
  if(!combo.length) return pickOne(pool.slice(0,30));
  const shared=c=>PLAYERS.reduce((n,p)=>n+(p.clubs.has(c)&&combo.some(x=>p.clubs.has(x))?1:0),0);
  const top=pool.slice(0,45).map(c=>[c,shared(c)]).sort((a,b)=>b[1]-a[1]).slice(0,8).map(x=>x[0]);
  return pickOne(top.length?top:pool);
}
ENG.combo={
  slots(g){ const pl=arr(g.players), n=pl.length||1, k=g.size==="all"?n:Math.max(1,+g.size||2);
    return Array.from({length:k},(_,i)=>pl[(g.round+i)%n]); },
  async start(set){
    const players=onlineUids(), t=now();
    return {kind:"combo",at:t,round:0,total:+set.rounds||5,size:set.size||"all",secs:+set.secs||45,pickSecs:20,players,
      phase:"pick",pickEndsAt:t+21000,scores:{}};
  },
  async hostTick(){
    const g=S.game;
    if(g.phase==="pick"){ const picks=S.answers["p"+g.round]||{}, slots=this.slots(g), mine={};
      slots.forEach(u=>mine[u]=(mine[u]||0)+1);
      const done=Object.keys(mine).every(u=>arr(picks[u]).length>=mine[u]);
      if(done||now()>g.pickEndsAt) await this.lock(); }
    else if(g.phase==="play"){ const ans=S.answers[g.round]||{}; const all=arr(g.players).every(u=>ans[u]!=null);
      if(now()>g.endsAt+1500||(all&&now()>g.startsAt)) await this.score(); }
    else if(g.phase==="results"&&now()>g.nextAt) await this.next();
  },
  async lock(){
    const g=clone(S.game); if(g.phase!=="pick") return;
    const picks=S.answers["p"+g.round]||{}, slots=this.slots(g), used={}, combo=[], by=[];
    slots.forEach(u=>{ const list=arr(picks[u]); used[u]=used[u]||0; let c=list[used[u]++];
      if(c==null||combo.includes(+c)||!CLUBS[+c]){ c=comboFill(combo); by.push(null); } else by.push(u); combo.push(+c); });
    g.combo=combo; g.by=by; g.phase="play"; g.startsAt=now()+3500; g.endsAt=g.startsAt+g.secs*1000;
    await setGame(g);
    sys(`➕ Combo: ${combo.map(c=>CLUBS[c].name).join(" + ")}`);
  },
  async score(){
    const g=clone(S.game); if(g.phase!=="play") return;
    const ans=S.answers[g.round]||{}, k=g.combo.length, res={};
    g.scores=g.scores||{};   // Firebase drops empty objects, so this may be missing
    arr(g.players).forEach(u=>{ const id=ans[u]; const m=id!=null&&PLAYERS[id]?comboCover(id,g.combo):0; const pts=comboPts(m,k);
      res[u]={id:id==null?null:+id,m,pts}; if(pts) g.scores[u]=(g.scores[u]||0)+pts; });
    g.res=g.res||{}; g.res["r"+g.round]=res; g.combos=g.combos||{}; g.combos["r"+g.round]=g.combo; g.phase="results"; g.nextAt=now()+12000;
    await setGame(g);
    const full=Object.keys(res).filter(u=>res[u].m===k&&k>=2);
    if(full.length) sys(`🎯 Full combo: ${full.map(pname).join(" & ")}`);
  },
  async next(){
    const g=clone(S.game); if(g.phase!=="results") return;
    if(g.round+1>=g.total){ g.phase="over"; g.scores=g.scores||{}; await setGame(g);
      const sc=g.scores||{}, best=Math.max(0,...Object.values(sc)); const win=Object.keys(sc).filter(u=>sc[u]===best&&best>0);
      if(win.length){ await award(win,3,true); sys(`🏆 ${win.map(pname).join(" & ")} won Team Combo with ${best} points`); } return; }
    g.round++; g.phase="pick"; g.pickEndsAt=now()+21000; delete g.combo; delete g.by; delete g.nextAt; await setGame(g);
  },
  myPicks(g){ return arr((S.answers["p"+g.round]||{})[S.uid]).map(Number); },
  best(combo,n=4){ // the most famous players covering the most clubs of the combo (PLAYERS is in fame order)
    let top=0; const scored=[]; PLAYERS.forEach(p=>{ const m=combo.filter(c=>p.clubs.has(c)).length; if(!m) return; if(m>top) top=m; scored.push([p,m]); });
    return {top,list:scored.filter(x=>x[1]===top).slice(0,n).map(x=>x[0])}; },
  answers(combo,n){ // chips of players who played for these clubs
    const k=combo.length, b=this.best(combo,n); if(!b.list.length) return "";
    return `<div class="section-label"><span>${b.top===k&&k>=2?"Played for all of them":k===1?"Played there":"Best possible: "+b.top+" of "+k}</span></div>
      <div class="combo-ans">${b.list.map(p=>`<span class="combo-pl"><i>${COUNTRIES[p.k].flag}</i>${E(p.base)}</span>`).join("")}</div>`; },
  render(st){
    const g=S.game, r=g.round, k=this.slots(g).length, inGame=arr(g.players).includes(S.uid);
    const head=(sub,cat)=>`<div class="prompt"><span class="who">Team Combo · round ${r+1} of ${g.total}${sub?" · "+sub:""}</span><span class="cat">${cat}</span></div>`;
    if(g.phase==="over"){
      if(skel(st,`cb-over-${g.at}`,`<h3 class="view-title" style="font-size:34px">Full time</h3><div id="cb-stand"></div><div id="cb-end"></div><div id="cb-recap"></div>`)){
        const combos=g.combos||{}, res=g.res||{};
        q("cb-recap").innerHTML=Array.from({length:g.total},(_,i)=>i).filter(i=>arr(combos["r"+i]).length).map(i=>{ const c=arr(combos["r"+i]).map(Number), mine=(res["r"+i]||{})[S.uid], p=mine&&mine.id!=null?PLAYERS[mine.id]:null;
          return `<div class="panel combo-recap"><div class="section-label"><span>Round ${i+1}</span>${mine?`<span>${p?`You: ${E(p.base)} · ${mine.m}/${c.length}`:"You: no answer"}</span>`:""}</div><div class="combo-clubs">${c.map(clubChip).join("")}</div>${this.answers(c,5)}</div>`; }).join("");
        const sc=g.scores||{}; const ord=arr(g.players).slice().sort((a,b)=>(sc[b]||0)-(sc[a]||0));
        q("cb-stand").innerHTML=`<div class="standings">${ord.map(u=>`<div><span>${E(pav(u))} ${E(pname(u))}</span><b>${sc[u]||0} pts</b></div>`).join("")}</div>`;
        q("cb-end").innerHTML=endButtons(); bindEnd(st);
        if(ord[0]===S.uid&&(sc[S.uid]||0)>0){ SFX.play("win"); confetti(); }
      }
      return;
    }
    if(g.phase==="pick"){
      const slots=this.slots(g), mineN=slots.filter(u=>u===S.uid).length;
      if(skel(st,`cb-pick-${g.at}-${r}`,`${head("pick the clubs",`${k} club${k>1?"s":""} in this combo`)}
          ${clockHTML("cb-clock",g.pickEndsAt,20,true)}
          ${mineN?`<div class="search"><input id="cb-club" type="text" autocomplete="off" spellcheck="false" placeholder="Type a club…" aria-label="Pick a club"><div class="suggest" id="cb-sug" role="listbox" hidden></div></div>`:""}
          <div class="feedback" id="cb-fb" aria-live="polite"></div>
          <div class="section-label"><span>Who's picking</span><span>A club is drawn for anyone who runs out of time</span></div><div class="ol-board" id="cb-pickers"></div>`)){
        if(mineN) clubSearch(q("cb-club"),q("cb-sug"),c=>this.pick(c),c=>this.myPicks(S.game).includes(c));
      }
      const picks=S.answers["p"+r]||{}, need={}; slots.forEach(u=>need[u]=(need[u]||0)+1);
      const mine=this.myPicks(g);
      if(q("cb-club")){ const left=(need[S.uid]||0)-mine.length; q("cb-club").disabled=left<=0; q("cb-club").placeholder=left>0?(mine.length?`Pick ${left} more club${left>1?"s":""}…`:`Pick ${need[S.uid]>1?need[S.uid]+" clubs":"a club"}…`):"Done. The combo is revealed when everyone has picked.";
        q("cb-fb").innerHTML=mine.length?`Your pick${mine.length>1?"s":""}: ${mine.map(clubChip).join(" ")}`:""; }
      q("cb-pickers").innerHTML=Object.keys(need).map(u=>{ const n=arr(picks[u]).length; return `<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${n>=need[u]?"✓ picked":"choosing…"}</span><b class="pts">${Math.min(n,need[u])}/${need[u]}</b></div>`; }).join("");
      return;
    }
    const combo=g.combo||[];
    if(g.phase==="results"){
      if(skel(st,`cb-res-${g.at}-${r}`,`${head("results",combo.map(c=>E(CLUBS[c].name)).join(" + "))}<div class="combo-clubs">${combo.map(clubChip).join("")}</div><div id="cb-res"></div><div id="cb-could"></div>
          <div class="actions">${S.host?`<button class="btn primary" id="cb-next">${r+1>=g.total?"Final whistle":"Next round"}</button>`:""}<span class="note" id="cb-auto"></span></div>`)){
        const res=(g.res||{})["r"+r]||{};
        q("cb-res").innerHTML=Object.keys(res).sort((a,b)=>res[b].pts-res[a].pts).map(u=>{ const x=res[u], p=x.id!=null?PLAYERS[x.id]:null;
          return `<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}${p?` · <b>${E(p.base)}</b>`:""}</span><span class="st">${p?`${x.m}/${k} club${k>1?"s":""}${x.m===k&&k>=2?" 🎯":""}`:"no answer"}</span><b class="pts">+${x.pts}</b></div>`; }).join("");
        q("cb-could").innerHTML=this.answers(combo,6);
        if(q("cb-next")) q("cb-next").onclick=()=>Host.run(()=>this.next());
        if(res[S.uid]&&res[S.uid].m===k&&k>=2&&window.FX) FX.win("Full combo!");
      }
      return;
    }
    // play
    const mine=(S.answers[r]||{})[S.uid];
    if(skel(st,`cb-play-${g.at}-${r}`,`${head(k>1?"name a player who played for all of them":"name a player who played for it",combo.map(c=>E(CLUBS[c].name)).join(" + "))}
        <div class="combo-clubs">${combo.map((c,i)=>clubChip(c)+(g.by&&g.by[i]?`<small class="combo-by">${E(pname(g.by[i]))}</small>`:"")).join("")}</div>
        <div class="ol-count" id="cb-count"></div>
        ${clockHTML("cb-clock",g.endsAt,g.secs,true)}
        ${inGame?`<form class="answer" id="cb-form"><input id="cb-in" autocomplete="off" spellcheck="false" placeholder="Name one player…" aria-label="Player name"><button class="btn primary">Lock in</button></form>`:`<div class="ol-note">You'll play from the next game.</div>`}
        <div class="feedback" id="cb-fb" aria-live="polite"></div>
        <div class="section-label"><span>Answers</span><span>1 point per club · all ${k} = ${k>=2?2*k:1} points</span></div><div class="ol-board" id="cb-live"></div>`)){
      if(q("cb-form")) q("cb-form").onsubmit=e=>{ e.preventDefault(); const v=q("cb-in").value; if(v.trim()) this.answer(v); };
      this.clientTick();
    }
    if(q("cb-in")&&mine!=null){ const p=PLAYERS[mine], m=comboCover(mine,combo); q("cb-in").disabled=true; q("cb-in").value=""; q("cb-in").placeholder=`Locked in: ${p.base}`;
      q("cb-fb").className="feedback ok"; q("cb-fb").textContent=`🔒 ${p.base} · ${m}/${k} club${k>1?"s":""} → +${comboPts(m,k)}`; }
    const ans=S.answers[r]||{};
    q("cb-live").innerHTML=arr(g.players).map(u=>`<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${ans[u]!=null?"🔒 locked in":"thinking…"}</span><b class="pts">${(g.scores||{})[u]||0}</b></div>`).join("");
  },
  pick(c){
    const g=S.game; if(g.phase!=="pick") return; const mine=this.myPicks(g), need=this.slots(g).filter(u=>u===S.uid).length;
    if(mine.length>=need) return;
    if(mine.includes(c)){ const fb=q("cb-fb"); fb.className="feedback err"; fb.textContent=`${CLUBS[c].name} is already in your picks.`; return; }
    S.net.set(R(`answers/p${g.round}/${S.uid}`),mine.concat([c])); SFX.play("ok");
  },
  answer(v){
    const g=S.game, fb=q("cb-fb"), combo=g.combo||[];
    if(g.phase!=="play"||now()<g.startsAt||now()>g.endsAt) return;
    if((S.answers[g.round]||{})[S.uid]!=null) return;
    const r=resolve(v,p=>combo.some(c=>p.clubs.has(c)));
    if(!r){ fb.className="feedback err"; fb.textContent=`No player called “${v}” in the database.`; SFX.play("bad"); return; }
    if(!r.ok){ fb.className="feedback err"; fb.textContent=`${r.p.base} never played for any of these clubs.`; SFX.play("bad"); return; }
    S.net.set(R(`answers/${g.round}/${S.uid}`),r.p.id); track("names"); SFX.play(comboCover(r.p.id,combo)===combo.length?"win":"ok");
  },
  clientTick(){
    const g=S.game; if(!g||g.kind!=="combo") return;
    if(g.phase==="results"){ const a=q("cb-auto"); if(a) a.textContent=`Next round in ${Math.max(0,Math.ceil((g.nextAt-now())/1000))}s`; return; }
    if(g.phase!=="play") return;
    const inp=q("cb-in"), cnt=q("cb-count"); if(!cnt) return; const t=now();
    if(t<g.startsAt){ const s=Math.ceil((g.startsAt-t)/1000); if(cnt.textContent!==String(s)){ cnt.textContent=String(s); SFX.play("tick"); } if(inp) inp.disabled=true; }
    else if(t<=g.endsAt){ if(cnt.textContent){ cnt.textContent=""; SFX.play("go"); } if(inp&&inp.disabled&&(S.answers[g.round]||{})[S.uid]==null){ inp.disabled=false; inp.focus(); } }
  }
};


/* ================= Starting XI =================
   A real line-up from a famous match appears as 11 shirts on a pitch. Name the players to turn the shirts over. */
const XI=(()=>{
  const list=()=>(EX.xi||[]);
  // lines from the goal up; each line is spread left to right
  const ROW={"Goalkeeper":[90,"C"],"Sweeper":[76,"C"],"Centre-Back":[74,"C"],"Left-Back":[74,"L"],"Right-Back":[74,"R"],"Defender":[74,"C"],
    "Defensive Midfield":[59,"C"],"Central Midfield":[45,"C"],"Left Midfield":[45,"L"],"Right Midfield":[45,"R"],"Midfield":[45,"C"],
    "Attacking Midfield":[31,"C"],"Left Winger":[15,"L"],"Right Winger":[15,"R"],"Second Striker":[15,"C"],"Centre-Forward":[15,"C"],"Attack":[15,"C"]};
  function layout(st){
    const rows={}; st.forEach((s,i)=>{ const r=ROW[s[2]]||[48,"C"]; (rows[r[0]]=rows[r[0]]||[]).push([i,r[1]]); });
    const out=new Array(st.length);
    Object.entries(rows).forEach(([y,items])=>{ const ord=items.sort((a,b)=>({L:0,C:1,R:2}[a[1]]-{L:0,C:1,R:2}[b[1]]));
      const n=ord.length; ord.forEach(([i,side],j)=>{ let x=n===1?50:(n===2?32+36*j:12+76*j/(n-1)); if(n===1&&side==="L") x=18; if(n===1&&side==="R") x=82;
        out[i]={x,y:+y+(n>=5&&j%2?4:0)}; }); });
    // full-backs and wingers alone on a side line sit wide
    return out;
  }
  const surname=n=>{ const t=norm(n).trim().split(/\s+/); return t[t.length-1]; };
  function match(v,xi,taken){
    const st=xi[7], t=norm(v.trim()); if(!t) return {err:"empty"};
    const ids=new Set(st.map(s=>s[0]).filter(i=>i>=0));
    const r=resolve(v,p=>ids.has(p.id));
    let slot=-1;
    if(r&&r.ok) slot=st.findIndex(s=>s[0]===r.p.id);
    if(slot<0) slot=st.findIndex((s,i)=>s[0]<0&&(norm(s[1])===t||surname(s[1])===t));
    if(slot<0) return {err:r?"not":"unknown",p:r&&r.p};
    if(taken[slot]!=null) return {err:"taken",slot};
    return {slot};
  }
  const shirtName=s=>s[0]>=0?PLAYERS[s[0]].base:s[1];
  const flagOf=s=>s[0]>=0?COUNTRIES[PLAYERS[s[0]].k].flag:"";
  function pitch(xi,shown,opts={}){
    const pos=layout(xi[7]);
    return `<div class="xi-pitch"><i class="xi-line xi-half"></i><i class="xi-line xi-circle"></i><i class="xi-line xi-box"></i><i class="xi-line xi-box6"></i>
      ${xi[7].map((s,i)=>{ const on=shown[i]!=null, miss=opts.reveal&&!on;
        return `<div class="xi-slot${on?" on":""}${miss?" miss":""}" style="left:${pos[i].x}%;top:${pos[i].y}%" data-slot="${i}">
          <span class="xi-shirt"><b>${s[3]||""}</b>${(opts.flags||[]).includes(i)&&!on?`<i>${flagOf(s)}</i>`:""}</span>
          <span class="xi-name">${on||miss?E(shirtName(s)):"&nbsp;"}${on&&shown[i]!==true&&opts.by?`<small>${E(opts.by(shown[i]))}</small>`:""}</span></div>`; }).join("")}</div>`;
  }
  const head=xi=>`<div class="prompt"><span class="who">${E(xi[2])} · ${E(xi[3])} · ${E(xi[4])}</span><span class="cat">${E(xi[0])}</span><span class="xi-team">Name ${E(xi[1])}'s starting XI</span></div>`;
  return {list,layout,match,pitch,head,shirtName};
})();
const XISolo={
  open(){
    const main=q("ol-main"); S.view="xi"; const cfg=ls.get("arc-xi",{pool:"top",secs:150}); const best=ls.get("arc-xi-best",0);
    main.innerHTML=`<h2 class="view-title">Starting XI</h2>
      <p class="lede">A real line-up from a famous night appears as 11 shirts on the pitch, with shirt numbers and positions. Name the players to turn the shirts over before time runs out.</p>
      <div class="panel">
        <div class="field"><span>Matches</span><div class="seg" id="xis-pool">${[["top","Biggest nights"],["all","All 360 matches"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${v===cfg.pool}">${l}</button>`).join("")}</div></div>
        <div class="field"><span>Time</span><div class="seg" id="xis-secs">${[[90,"90s"],[150,"2½ min"],[240,"4 min"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${v===cfg.secs}">${l}</button>`).join("")}</div></div>
        <button class="btn primary go" id="xis-go">Kick off</button>
        ${best?`<p class="note" style="margin:0">Best: ${best}/11</p>`:""}
      </div><p class="note">Playing with friends? Choose <b>Starting XI</b> in an online room and fill the pitch together.</p>`;
    const seg=(id,k)=>q(id).querySelectorAll("button").forEach(b=>b.onclick=()=>{ q(id).querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true"); cfg[k]=k==="secs"?+b.dataset.v:b.dataset.v; });
    seg("xis-pool","pool"); seg("xis-secs","secs");
    q("xis-go").onclick=()=>{ ls.set("arc-xi",cfg); this.start(cfg); };
  },
  start(cfg){
    const L=XI.list(), pool=cfg.pool==="top"?L.slice(0,150):L, seen=ls.get("arc-xi-seen",[]);
    let i=pickOne(pool.map((_,j)=>j).filter(j=>!seen.includes(j))); if(i==null) i=rnd(pool.length);
    ls.set("arc-xi-seen",seen.concat([i]).slice(-120));
    this.st={xi:pool[i],shown:{},flags:[],hints:3,secs:cfg.secs,end:now()+cfg.secs*1000,cfg}; this.paint(true);
    clearInterval(this.iv); this.iv=setInterval(()=>{ if(S.view!=="xi"){ clearInterval(this.iv); return; } if(now()>=this.st.end) this.finish(); },250);
  },
  paint(fresh){
    const st=this.st, n=Object.keys(st.shown).length, main=q("ol-main");
    if(fresh) main.innerHTML=`<h2 class="view-title">Starting XI</h2>${XI.head(st.xi)}
      ${clockHTML("xis-clock",st.end,st.secs,true)}
      <form class="answer" id="xis-form"><input id="xis-in" autocomplete="off" spellcheck="false" placeholder="Name a player…" aria-label="Player name"><button class="btn primary">Enter</button></form>
      <div class="feedback" id="xis-fb" aria-live="polite"></div>
      <div id="xis-pitch"></div>
      <div class="actions"><button class="btn" id="xis-hint"></button><button class="btn ghost" id="xis-give">Reveal the XI</button></div>`;
    q("xis-pitch").innerHTML=XI.pitch(st.xi,st.shown,{flags:st.flags,reveal:st.over});
    q("xis-hint").textContent=`🏳️ Show a flag (${st.hints} left)`; q("xis-hint").disabled=!st.hints||st.over;
    if(fresh){ q("xis-form").onsubmit=e=>{ e.preventDefault(); const v=q("xis-in").value; q("xis-in").value=""; if(v.trim()) this.guess(v); };
      q("xis-hint").onclick=()=>{ const left=st.xi[7].map((s,i)=>i).filter(i=>st.shown[i]==null&&!st.flags.includes(i)&&st.xi[7][i][0]>=0); if(!left.length||!st.hints) return; st.flags.push(pickOne(left)); st.hints--; this.paint(); };
      q("xis-give").onclick=()=>this.finish(); q("xis-in").focus(); }
    const t=q("xis-team"); if(t) t.textContent=`${n}/11`;
  },
  guess(v){
    const st=this.st, fb=q("xis-fb"); if(st.over) return;
    const r=XI.match(v,st.xi,st.shown);
    if(r.err==="taken"){ fb.className="feedback err"; fb.textContent=`${XI.shirtName(st.xi[7][r.slot])} is already on the pitch.`; return; }
    if(r.err){ fb.className="feedback err"; fb.textContent=r.p?`${r.p.base} didn't start this match.`:`No player called “${v}” in the database.`; SFX.play("bad"); return; }
    st.shown[r.slot]=true; track("names"); SFX.play("ok"); fb.className="feedback ok"; fb.textContent=`✓ ${XI.shirtName(st.xi[7][r.slot])} · #${st.xi[7][r.slot][3]||"?"}`;
    this.paint(); if(Object.keys(st.shown).length===11) this.finish(true);
  },
  finish(all){
    const st=this.st; if(st.over) return; st.over=true; clearInterval(this.iv);
    const n=Object.keys(st.shown).length; if(n>ls.get("arc-xi-best",0)) ls.set("arc-xi-best",n);
    this.paint(); q("xis-in").disabled=true;
    const box=document.createElement("div"); box.className="panel"; box.id="xis-end";
    box.innerHTML=`<h3 class="view-title" style="font-size:30px">${n===11?"Full XI! 🏆":n>=8?"So close":"Full time"}</h3><p class="note" style="margin:0">You named ${n} of 11.</p>
      <div class="actions"><button class="btn primary" id="xis-next">Next match</button><button class="btn ghost" id="xis-set">Change settings</button></div>`;
    q("xis-pitch").after(box); q("xis-next").onclick=()=>this.start(st.cfg); q("xis-set").onclick=()=>this.open();
    if(n===11){ SFX.play("win"); if(window.FX) FX.win("Full XI!"); } else SFX.play("draw");
  }
};
ENG.xi={
  async start(set){ const L=XI.list(), pool=set.pool==="all"?L:L.slice(0,150), t=now()+4000;
    const picks=shuffle(pool.map((_,j)=>j)).slice(0,+set.rounds||3);
    return {kind:"xi",at:now(),round:0,total:picks.length,picks,pool:set.pool||"top",secs:+set.secs||150,startsAt:t,endsAt:t+(+set.secs||150)*1000,phase:"play",players:onlineUids()}; },
  xi(g){ const L=XI.list(); return (g.pool==="all"?L:L.slice(0,150))[g.picks[g.round]]; },
  claims(g){ const ans=S.answers[g.round]||{}, best={}; Object.entries(ans).forEach(([u,list])=>arr(list).forEach(c=>{ if(!best[c.s]||c.t<best[c.s].t) best[c.s]={u,t:c.t}; })); return best; },
  async hostTick(){ const g=S.game;
    if(g.phase==="play"){ const n=Object.keys(this.claims(g)).length; if(now()>g.endsAt+1000||n>=11) await this.score(); }
    else if(g.phase==="results"&&now()>g.nextAt) await this.next(); },
  async score(){ const g=clone(S.game); if(g.phase!=="play") return; const cl=this.claims(g); g.scores=g.scores||{}; const res={};
    Object.values(cl).forEach(c=>{ res[c.u]=(res[c.u]||0)+1; g.scores[c.u]=(g.scores[c.u]||0)+1; });
    g.res=g.res||{}; g.res["r"+g.round]={cl,res,n:Object.keys(cl).length}; g.phase="results"; g.nextAt=now()+12000; await setGame(g);
    sys(`⚽ Starting XI: ${Object.keys(cl).length}/11 named`); },
  async next(){ const g=clone(S.game); if(g.phase!=="results") return;
    if(g.round+1>=g.total){ g.phase="over"; g.scores=g.scores||{}; await setGame(g); const sc=g.scores, best=Math.max(0,...Object.values(sc)), win=Object.keys(sc).filter(u=>sc[u]===best&&best>0);
      if(win.length){ await award(win,3,true); sys(`🏆 ${win.map(pname).join(" & ")} won Starting XI with ${best} points`); } return; }
    g.round++; g.phase="play"; g.startsAt=now()+4000; g.endsAt=g.startsAt+g.secs*1000; delete g.nextAt; await setGame(g); },
  render(st){
    const g=S.game, xi=this.xi(g), inGame=arr(g.players).includes(S.uid);
    if(g.phase==="over"){ if(skel(st,`xi-over-${g.at}`,`<h3 class="view-title" style="font-size:34px">Full time</h3><div id="xio-stand"></div><div id="xio-end"></div>`)){
        const sc=g.scores||{}, ord=arr(g.players).slice().sort((a,b)=>(sc[b]||0)-(sc[a]||0));
        q("xio-stand").innerHTML=`<div class="standings">${ord.map(u=>`<div><span>${E(pav(u))} ${E(pname(u))}</span><b>${sc[u]||0} pts</b></div>`).join("")}</div>`; q("xio-end").innerHTML=endButtons(); bindEnd(st); } return; }
    const cl=g.phase==="results"?((g.res||{})["r"+g.round]||{}).cl||{}:this.claims(g), shown={}; Object.entries(cl).forEach(([s,c])=>shown[s]=c.u);
    const key=`xi-${g.at}-${g.round}-${g.phase}`;
    if(skel(st,key,`<div class="section-label"><span>Match ${g.round+1} of ${g.total}</span><span>First to name a player gets the point</span></div>${XI.head(xi)}
        ${g.phase==="play"?`<div class="ol-count" id="xio-count"></div>${clockHTML("xio-clock",g.endsAt,g.secs,true)}${inGame?`<form class="answer" id="xio-form"><input id="xio-in" autocomplete="off" spellcheck="false" placeholder="Name a player…" aria-label="Player name"><button class="btn primary">Enter</button></form>`:""}<div class="feedback" id="xio-fb" aria-live="polite"></div>`
          :`<div class="actions">${S.host?`<button class="btn primary" id="xio-next">${g.round+1>=g.total?"Final whistle":"Next match"}</button>`:""}<span class="note" id="xio-auto"></span></div>`}
        <div id="xio-pitch"></div><div class="ol-board" id="xio-board"></div>`)){
      if(q("xio-form")) q("xio-form").onsubmit=e=>{ e.preventDefault(); const v=q("xio-in").value; q("xio-in").value=""; if(v.trim()) this.guess(v); };
      if(q("xio-next")) q("xio-next").onclick=()=>Host.run(()=>this.next());
      this.clientTick();
    }
    q("xio-pitch").innerHTML=XI.pitch(xi,shown,{reveal:g.phase==="results",by:u=>pname(u)});
    const pts={}; Object.values(cl).forEach(c=>pts[c.u]=(pts[c.u]||0)+1);
    q("xio-board").innerHTML=arr(g.players).map(u=>`<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${pts[u]||0} this match</span><b class="pts">${(g.scores||{})[u]||0}</b></div>`).join("");
  },
  guess(v){ const g=S.game, fb=q("xio-fb"); if(g.phase!=="play"||now()<g.startsAt||now()>g.endsAt) return;
    const cl=this.claims(g), taken={}; Object.keys(cl).forEach(s=>taken[s]=1);
    const r=XI.match(v,this.xi(g),taken);
    if(r.err==="taken"){ fb.className="feedback err"; fb.textContent=`${XI.shirtName(this.xi(g)[7][r.slot])} is already on the pitch.`; return; }
    if(r.err){ fb.className="feedback err"; fb.textContent=r.p?`${r.p.base} didn't start this match.`:`No player called “${v}” in the database.`; SFX.play("bad"); return; }
    const mine=arr((S.answers[g.round]||{})[S.uid]).concat([{s:r.slot,t:now()}]);
    S.net.set(R(`answers/${g.round}/${S.uid}`),mine); track("names"); SFX.play("ok"); fb.className="feedback ok"; fb.textContent=`✓ ${XI.shirtName(this.xi(g)[7][r.slot])}`; },
  clientTick(){ const g=S.game; if(!g||g.kind!=="xi") return;
    if(g.phase==="results"){ const a=q("xio-auto"); if(a) a.textContent=`Next match in ${Math.max(0,Math.ceil((g.nextAt-now())/1000))}s`; return; }
    if(g.phase!=="play") return; const inp=q("xio-in"), cnt=q("xio-count"); if(!cnt) return; const t=now();
    if(t<g.startsAt){ const s=Math.ceil((g.startsAt-t)/1000); if(cnt.textContent!==String(s)){ cnt.textContent=String(s); SFX.play("tick"); } if(inp) inp.disabled=true; }
    else if(t<=g.endsAt){ if(cnt.textContent){ cnt.textContent=""; SFX.play("go"); } if(inp&&inp.disabled){ inp.disabled=false; inp.focus(); } } }
};

/* ================= Six Degrees =================
   Link two players through teammates: same club in the same season. */
const DEG=(()=>{
  let buckets=null; const mateCache=new Map();
  function build(){ if(buckets) return; buckets=new Map();
    RAWD.players.forEach((row,id)=>{ const f=row[5]; for(let i=0;i<f.length;i+=3){ const c=f[i], a=f[i+1], b=f[i+2]; if(!a||!b||b-a>25) continue;
      for(let y=a;y<=b;y++){ const k=c*10000+y; let l=buckets.get(k); if(!l) buckets.set(k,l=[]); l.push(id); } } }); }
  function stints(id){ const f=RAWD.players[id][5], out=[]; for(let i=0;i<f.length;i+=3) if(f[i+1]&&f[i+2]) out.push([f[i],f[i+1],f[i+2]]); return out; }
  function mates(id){ build(); if(mateCache.has(id)) return mateCache.get(id); const s=new Set();
    stints(id).forEach(([c,a,b])=>{ if(b-a>25) return; for(let y=a;y<=b;y++) (buckets.get(c*10000+y)||[]).forEach(o=>{ if(o!==id) s.add(o); }); });
    if(mateCache.size>4000) mateCache.clear(); mateCache.set(id,s); return s; }
  function link(a,b){ const sb=stints(b);
    for(const [c,x0,x1] of stints(a)) for(const [c2,y0,y1] of sb) if(c===c2&&x0<=y1&&y0<=x1){ const f=Math.max(x0,y0), t=Math.min(x1,y1); return {c,f,t}; }
    return null; }
  const linkText=l=>l?`${CLUBS[l.c].name} · ${l.f===l.t?`${l.f}/${String(l.f+1).slice(2)}`:`${l.f}–${String(l.t+1).slice(2)}`}`:"";
  /* players are stored most famous first, so the index is a fame rank.
     A level sets how famous the two ends are and which players the intended chain may use. */
  const LEVEL={stars:{ends:350,mid:2500,big:60},known:{ends:1200,mid:5000,big:150},any:{ends:3400,mid:Infinity,big:0}};
  const lv=k=>LEVEL[k]||LEVEL.known;
  /* easier levels also require players who played for one of the best-known clubs, so the ends are names people know */
  const bigSets={};
  function bigOk(level){ const L=lv(level); if(!L.big) return ()=>true; if(!bigSets[level]){ const top=new Set(CLUBS.map((c,i)=>i).sort((a,b)=>clubFame[b]-clubFame[a]).slice(0,L.big));
      bigSets[level]=new Set(PLAYERS.filter(p=>[...p.clubs].some(c=>top.has(c))).map(p=>p.id)); } const S2=bigSets[level]; return id=>S2.has(id); }
  function path(a,b,max=7,cap=Infinity,ok=()=>true){ if(a===b) return [a]; const prev=new Map([[a,-1]]); let front=[a];
    for(let d=0;d<max&&front.length;d++){ const nx=[]; for(const u of front){ for(const v of mates(u)){ if(prev.has(v)) continue; if(v===b){ const p=[b]; let x=u; while(x!==-1){ p.unshift(x); x=prev.get(x); } return p; } if(v>=cap||!ok(v)) continue; prev.set(v,u); nx.push(v); } } front=nx; }
    return null; }
  // the friendliest chain: through famous players if possible, otherwise anyone
  const bestPath=(a,b,level)=>path(a,b,7,lv(level).mid,bigOk(level))||path(a,b,7,lv(level).mid)||path(a,b,7);
  function puzzle(links,level){ build(); const L=lv(level), ok=bigOk(level);
    const within=(a,n)=>{ const seen=new Set([a]); let front=[a]; for(let d=0;d<n&&front.length;d++){ const nx=[]; for(const u of front) for(const v of mates(u)) if(!seen.has(v)){ seen.add(v); nx.push(v); } front=nx; } return seen; };
    const tryWith=(ends,n)=>{ const pool=PLAYERS.filter(p=>p.id<ends&&ok(p.id)&&stints(p.id).length>=2);
      for(let tries=0;tries<45;tries++){
        const A=pickOne(pool); const dist=new Map([[A.id,0]]); let front=[A.id];
        for(let d=0;d<n&&front.length;d++){ const nx=[]; for(const u of front) for(const v of mates(u)) if(!dist.has(v)){ dist.set(v,d+1); if(v<L.mid&&ok(v)) nx.push(v); } front=nx; }
        let far=pool.filter(p=>dist.get(p.id)===n&&Math.abs(p.born-A.born)>=6); if(!far.length) continue;
        const near=within(A.id,n-1); far=far.filter(p=>!near.has(p.id));   // no shorter chain through anyone
        if(far.length){ const B=pickOne(far); return {a:A.id,b:B.id,best:n}; } }
      return null; };
    // stars rarely sit 4 links apart: widen the pool a little, then shorten the distance
    return tryWith(L.ends,links)||tryWith(L.ends*2,links)||(links>2?tryWith(L.ends*2,links-1):null); }
  /* hints for the next step: 1 = club and season, 2 = initials, 3 = the name */
  function hint(last,b,level,n){
    const p=bestPath(last,b,level); if(!p||p.length<3) return "You're one link away: name a teammate of the target.";
    const nx=PLAYERS[p[1]], l=link(p[0],p[1]);
    if(n<=1) return `💡 Try someone from ${CLUBS[l.c].name} around ${l.f}.`;
    if(n===2) return `💡 Initials: ${nx.base.split(/\s+/).map(w=>w[0]+".").join(" ")} (${CLUBS[l.c].name})`;
    return `💡 ${nx.base}`;
  }
  return {mates,link,linkText,path,bestPath,puzzle,hint,isMate:(a,b)=>mates(a).has(b)};
})();
function degChain(chain,b,opts={}){
  const node=(id,cls)=>`<div class="deg-node ${cls||""}"><span class="ol-av">${COUNTRIES[PLAYERS[id].k].flag}</span><b>${E(PLAYERS[id].base)}</b></div>`;
  let h=""; chain.forEach((id,i)=>{ const add=opts.from!=null&&i>=opts.from; if(i) h+=`<div class="deg-link${add?" added":""}"><i></i><span>${E(DEG.linkText(DEG.link(chain[i-1],id)))}</span></div>`; h+=node(id,(i===0?"start ":"")+(add?"added":"")); });
  if(opts.done) h+=`<div class="deg-link done${opts.from!=null&&opts.from<=chain.length?" added":""}"><i></i><span>${E(DEG.linkText(DEG.link(chain[chain.length-1],b)))}</span></div>`+node(b,"end");
  else h+=`<div class="deg-gap"><i></i><span>${opts.gap||"?"}</span></div>`+node(b,"end dim");
  return `<div class="deg-chain">${h}</div>`;
}
const DegSolo={
  open(){
    const main=q("ol-main"); S.view="degrees"; const cfg=Object.assign({links:3,level:"stars"},ls.get("arc-deg",{}));
    main.innerHTML=`<h2 class="view-title">Six Degrees</h2>
      <p class="lede">Connect two players through teammates. Each player you name must have played with the one before (same club, same season). Reach the target in as few links as you can.</p>
      <div class="panel"><div class="field"><span>Distance</span><div class="seg" id="degs-l">${[[2,"Easy · 2 links"],[3,"Medium · 3"],[4,"Hard · 4"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${v===cfg.links}">${l}</button>`).join("")}</div></div>
        <div class="field"><span>Players</span><div class="seg" id="degs-v">${[["stars","⭐ Stars only"],["known","Well known"],["any","Any player"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${v===cfg.level}">${l}</button>`).join("")}</div></div>
        <button class="btn primary go" id="degs-go">Start</button></div>
      <p class="note">Playing with friends? Choose <b>Six Degrees</b> in an online room and race to connect.</p>`;
    q("degs-l").querySelectorAll("button").forEach(b=>b.onclick=()=>{ q("degs-l").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true"); cfg.links=+b.dataset.v; });
    q("degs-v").querySelectorAll("button").forEach(b=>b.onclick=()=>{ q("degs-v").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true"); cfg.level=b.dataset.v; });
    q("degs-go").onclick=()=>{ ls.set("arc-deg",cfg); this.start(cfg); };
  },
  start(cfg){ const z=DEG.puzzle(cfg.links,cfg.level); if(!z){ toast("Couldn't find a puzzle, try again."); return; }
    this.st={a:z.a,b:z.b,best:z.best,chain:[z.a],hints:0,hstep:0,cfg,t0:now()}; this.paint(true); },
  paint(fresh){
    const st=this.st, main=q("ol-main"), last=st.chain[st.chain.length-1];
    if(fresh) main.innerHTML=`<h2 class="view-title">Six Degrees</h2>
      <div class="prompt"><span class="who">Connect them in ${st.best} link${st.best>1?"s":""} or fewer</span><span class="cat">${E(PLAYERS[st.a].base)} → ${E(PLAYERS[st.b].base)}</span></div>
      <div id="degs-chain"></div>
      <form class="answer" id="degs-form"><input id="degs-in" autocomplete="off" spellcheck="false" aria-label="Player name"><button class="btn primary">Link</button></form>
      <div class="feedback" id="degs-fb" aria-live="polite"></div>
      <div class="actions"><button class="btn" id="degs-undo">↩ Undo</button><button class="btn" id="degs-hint">💡 Hint</button><button class="btn ghost" id="degs-give">Show the answer</button></div><div id="degs-end"></div>`;
    q("degs-chain").innerHTML=degChain(st.chain,st.b,{done:st.done});
    if(q("degs-in")){ q("degs-in").placeholder=`A teammate of ${PLAYERS[last].base}…`; q("degs-in").disabled=!!st.over; }
    q("degs-undo").disabled=st.chain.length<2||st.over; q("degs-hint").disabled=st.over; q("degs-give").disabled=st.over;
    if(fresh){ q("degs-form").onsubmit=e=>{ e.preventDefault(); const v=q("degs-in").value; q("degs-in").value=""; if(v.trim()) this.step(v); };
      q("degs-undo").onclick=()=>{ if(st.chain.length>1){ st.chain.pop(); st.hstep=0; q("degs-hint").textContent="💡 Hint"; this.paint(); } };
      q("degs-hint").onclick=()=>{ const fb=q("degs-fb"), last=st.chain[st.chain.length-1]; st.hstep=(st.hstep||0)+1; st.hints++;
        fb.className="feedback"; fb.textContent=DEG.hint(last,st.b,st.cfg.level,st.hstep); q("degs-hint").textContent=st.hstep>=3?"💡 Hint":`💡 More help (${3-st.hstep})`; };
      q("degs-give").onclick=()=>this.finish(false); q("degs-in").focus(); }
  },
  step(v){
    const st=this.st, fb=q("degs-fb"), last=st.chain[st.chain.length-1]; if(st.over) return;
    const r=resolve(v,p=>DEG.isMate(last,p.id));
    if(!r){ fb.className="feedback err"; fb.textContent=`No player called “${v}” in the database.`; SFX.play("bad"); return; }
    if(r.p.id===st.b){ if(DEG.isMate(last,st.b)){ st.done=true; return this.finish(true); } }
    if(!r.ok){ fb.className="feedback err"; fb.textContent=`${r.p.base} never played with ${PLAYERS[last].base}.`; SFX.play("bad"); return; }
    if(st.chain.includes(r.p.id)){ fb.className="feedback err"; fb.textContent=`${r.p.base} is already in your chain.`; return; }
    st.chain.push(r.p.id); st.hstep=0; q("degs-hint").textContent="💡 Hint"; fb.className="feedback ok"; fb.textContent=`✓ ${DEG.linkText(DEG.link(last,r.p.id))}`; SFX.play("ok");
    if(DEG.isMate(r.p.id,st.b)){ st.done=true; return this.finish(true); }
    this.paint();
  },
  finish(won){
    const st=this.st; st.over=true; const links=st.chain.length; this.paint();
    const best=DEG.bestPath(st.a,st.b,st.cfg.level)||[];
    const last=st.chain[st.chain.length-1], cont=!won&&st.chain.length>1?DEG.bestPath(last,st.b,st.cfg.level):null;
    q("degs-end").innerHTML=`<div class="panel"><h3 class="view-title" style="font-size:30px">${won?(links<=st.best?"Perfect link-up! 🔗":"Connected!"):"Here's a way through"}</h3>
      ${won?`<p class="note" style="margin:0">Your chain: ${links} link${links>1?"s":""} · shortest possible: ${best.length-1}${st.hints?` · ${st.hints} hint${st.hints>1?"s":""}`:""}</p>`:""}
      ${cont?`<div class="section-label"><span>Your chain, finished</span><span>${cont.length-1} more link${cont.length-1===1?"":"s"} from ${E(PLAYERS[last].base)}</span></div>${degChain(st.chain.concat(cont.slice(1,-1)),st.b,{done:true,from:st.chain.length})}`:""}
      <div class="section-label"><span>Shortest chain</span></div>${degChain(best.slice(0,-1),st.b,{done:true})}
      <div class="actions"><button class="btn primary" id="degs-next">New puzzle</button><button class="btn ghost" id="degs-set">Change distance</button></div></div>`;
    q("degs-next").onclick=()=>this.start(st.cfg); q("degs-set").onclick=()=>this.open();
    if(won){ track("names"); SFX.play("win"); if(window.FX&&links<=st.best) FX.win("Perfect link-up!"); }
  }
};
ENG.degrees={
  async start(set){ const links=+set.links||3, t=now()+4000, puzzles=[];
    for(let i=0;i<(+set.rounds||3);i++){ const z=DEG.puzzle(links,set.level); if(z) puzzles.push([z.a,z.b]); }
    return {kind:"degrees",at:now(),round:0,total:puzzles.length,puzzles,links,level:set.level||"stars",secs:+set.secs||150,startsAt:t,endsAt:t+(+set.secs||150)*1000,phase:"play",players:onlineUids()}; },
  async hostTick(){ const g=S.game;
    if(g.phase==="play"){ const ans=S.answers[g.round]||{}; const all=arr(g.players).every(u=>ans[u]&&ans[u].done); if(now()>g.endsAt+1000||(all&&now()>g.startsAt)) await this.score(); }
    else if(g.phase==="results"&&now()>g.nextAt) await this.next(); },
  async score(){ const g=clone(S.game); if(g.phase!=="play") return; const ans=S.answers[g.round]||{}; g.scores=g.scores||{};
    const fin=Object.keys(ans).filter(u=>ans[u].done).sort((a,b)=>arr(ans[a].c).length-arr(ans[b].c).length||ans[a].t-ans[b].t), res={};
    fin.forEach((u,i)=>{ const p=Math.max(1,([5,3,2][i]||1)-(+ans[u].h||0)); res[u]=p; g.scores[u]=(g.scores[u]||0)+p; });
    g.res=g.res||{}; g.res["r"+g.round]=res; g.phase="results"; g.nextAt=now()+14000; await setGame(g);
    if(fin.length) sys(`🔗 ${pname(fin[0])} linked them first with ${arr(ans[fin[0]].c).length} link${arr(ans[fin[0]].c).length>1?"s":""}`); },
  async next(){ const g=clone(S.game); if(g.phase!=="results") return;
    if(g.round+1>=g.total){ g.phase="over"; g.scores=g.scores||{}; await setGame(g); const sc=g.scores, best=Math.max(0,...Object.values(sc)), win=Object.keys(sc).filter(u=>sc[u]===best&&best>0);
      if(win.length){ await award(win,3,true); sys(`🏆 ${win.map(pname).join(" & ")} won Six Degrees with ${best} points`); } return; }
    g.round++; g.phase="play"; g.startsAt=now()+4000; g.endsAt=g.startsAt+g.secs*1000; delete g.nextAt; delete this.mine; await setGame(g); },
  my(g){ const k=`${g.at}-${g.round}`; if(!this.mine||this.mine.k!==k) this.mine={k,chain:[g.puzzles[g.round][0]],h:0,hstep:0}; return this.mine; },
  render(st){
    const g=S.game, inGame=arr(g.players).includes(S.uid);
    if(g.phase==="over"){ if(skel(st,`dg-over-${g.at}`,`<h3 class="view-title" style="font-size:34px">Full time</h3><div id="dgo-stand"></div><div id="dgo-end"></div>`)){
        const sc=g.scores||{}, ord=arr(g.players).slice().sort((a,b)=>(sc[b]||0)-(sc[a]||0));
        q("dgo-stand").innerHTML=`<div class="standings">${ord.map(u=>`<div><span>${E(pav(u))} ${E(pname(u))}</span><b>${sc[u]||0} pts</b></div>`).join("")}</div>`; q("dgo-end").innerHTML=endButtons(); bindEnd(st); } return; }
    const [a,b]=g.puzzles[g.round], ans=S.answers[g.round]||{}, me=ans[S.uid], mine=this.my(g);
    const key=`dg-${g.at}-${g.round}-${g.phase}`;
    if(skel(st,key,`<div class="prompt"><span class="who">Six Degrees · round ${g.round+1} of ${g.total} · fewest links wins</span><span class="cat">${E(PLAYERS[a].base)} → ${E(PLAYERS[b].base)}</span></div>
        ${g.phase==="play"?`<div class="ol-count" id="dgo-count"></div>${clockHTML("dgo-clock",g.endsAt,g.secs,true)}`:`<div class="actions">${S.host?`<button class="btn primary" id="dgo-next">${g.round+1>=g.total?"Final whistle":"Next round"}</button>`:""}<span class="note" id="dgo-auto"></span></div>`}
        <div id="dgo-chain"></div>
        ${g.phase==="play"&&inGame?`<form class="answer" id="dgo-form"><input id="dgo-in" autocomplete="off" spellcheck="false" aria-label="Player name"><button class="btn primary">Link</button></form><div class="feedback" id="dgo-fb" aria-live="polite"></div><div class="actions"><button class="btn" id="dgo-undo">↩ Undo</button><button class="btn" id="dgo-hint">💡 Hint (−1 pt)</button></div>`:""}
        <div class="ol-board" id="dgo-board"></div><div id="dgo-best"></div>`)){
      if(q("dgo-form")) q("dgo-form").onsubmit=e=>{ e.preventDefault(); const v=q("dgo-in").value; q("dgo-in").value=""; if(v.trim()) this.step(v); };
      if(q("dgo-undo")) q("dgo-undo").onclick=()=>{ const m=this.my(S.game); if(m.chain.length>1&&!(ans[S.uid]&&ans[S.uid].done)){ m.chain.pop(); m.hstep=0; this.render(st); } };
      if(q("dgo-hint")) q("dgo-hint").onclick=()=>{ const G=S.game, m=this.my(G); if(G.phase!=="play"||now()<G.startsAt) return; const A=S.answers[G.round]||{}; if(A[S.uid]&&A[S.uid].done) return;
        m.hstep++; m.h++; const fb=q("dgo-fb"); fb.className="feedback"; fb.textContent=DEG.hint(m.chain[m.chain.length-1],G.puzzles[G.round][1],G.level,m.hstep); };
      if(q("dgo-next")) q("dgo-next").onclick=()=>Host.run(()=>this.next());
      if(g.phase==="results"){ const p=DEG.bestPath(a,b,g.level)||[]; const m=this.my(g), mine=(S.answers[g.round]||{})[S.uid];
        const cont=!(mine&&mine.done)&&m.chain.length>1?DEG.bestPath(m.chain[m.chain.length-1],b,g.level):null;
        if(cont) q("dgo-best").insertAdjacentHTML("beforebegin",`<div class="section-label"><span>Your chain, finished</span><span>${cont.length-1} more link${cont.length-1===1?"":"s"}</span></div>${degChain(m.chain.concat(cont.slice(1,-1)),b,{done:true,from:m.chain.length})}`); q("dgo-best").innerHTML=`<div class="section-label"><span>Shortest chain</span></div>${degChain(p.slice(0,-1),b,{done:true})}`; }
      this.clientTick();
    }
    const done=me&&me.done;
    q("dgo-chain").innerHTML=degChain(done?arr(me.c):mine.chain,b,{done});
    if(q("dgo-in")){ const last=mine.chain[mine.chain.length-1]; q("dgo-in").placeholder=done?"Linked! Waiting for the others…":`A teammate of ${PLAYERS[last].base}…`; if(done) q("dgo-in").disabled=true; }
    const res=g.phase==="results"?(g.res||{})["r"+g.round]||{}:{};
    q("dgo-board").innerHTML=arr(g.players).map(u=>{ const x=ans[u]; return `<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${x&&x.done?`🔗 ${arr(x.c).length} link${arr(x.c).length>1?"s":""}${x.h?` · 💡${x.h}`:""}`:"searching…"}</span><b class="pts">${g.phase==="results"?"+"+(res[u]||0):(g.scores||{})[u]||0}</b></div>`; }).join("");
  },
  step(v){ const g=S.game, fb=q("dgo-fb"); if(g.phase!=="play"||now()<g.startsAt||now()>g.endsAt) return;
    const [a,b]=g.puzzles[g.round], m=this.my(g), last=m.chain[m.chain.length-1];
    const r=resolve(v,p=>DEG.isMate(last,p.id));
    if(!r){ fb.className="feedback err"; fb.textContent=`No player called “${v}” in the database.`; SFX.play("bad"); return; }
    const finish=()=>{ S.net.set(R(`answers/${g.round}/${S.uid}`),{done:true,c:m.chain,t:now()-g.startsAt,h:m.h}); SFX.play("win"); fb.className="feedback ok"; fb.textContent=`🔗 Linked in ${m.chain.length} link${m.chain.length>1?"s":""}!`; track("names"); };
    if(r.p.id===b&&DEG.isMate(last,b)) return finish();
    if(!r.ok){ fb.className="feedback err"; fb.textContent=`${r.p.base} never played with ${PLAYERS[last].base}.`; SFX.play("bad"); return; }
    if(m.chain.includes(r.p.id)){ fb.className="feedback err"; fb.textContent=`${r.p.base} is already in your chain.`; return; }
    m.chain.push(r.p.id); m.hstep=0; SFX.play("ok"); fb.className="feedback ok"; fb.textContent=`✓ ${DEG.linkText(DEG.link(last,r.p.id))}`;
    if(DEG.isMate(r.p.id,b)) return finish();
    this.render(q("ol-stage")); },
  clientTick(){ const g=S.game; if(!g||g.kind!=="degrees") return;
    if(g.phase==="results"){ const a=q("dgo-auto"); if(a) a.textContent=`Next round in ${Math.max(0,Math.ceil((g.nextAt-now())/1000))}s`; return; }
    if(g.phase!=="play") return; const inp=q("dgo-in"), cnt=q("dgo-count"); if(!cnt) return; const t=now(), ans=S.answers[g.round]||{};
    if(t<g.startsAt){ const s=Math.ceil((g.startsAt-t)/1000); if(cnt.textContent!==String(s)){ cnt.textContent=String(s); SFX.play("tick"); } if(inp) inp.disabled=true; }
    else if(t<=g.endsAt){ if(cnt.textContent){ cnt.textContent=""; SFX.play("go"); } if(inp&&inp.disabled&&!(ans[S.uid]&&ans[S.uid].done)){ inp.disabled=false; inp.focus(); } } }
};


/* ================= Penalty scene (Deep Cut) =================
   The camera flies in, the taker places the ball, then each answer becomes a penalty whose finish depends on how rare
   the answer was. There are two versions with the same controls: the 3D film in cinema/ (see FILM below), and this light
   one, a floodlit stadium drawn on a canvas in perspective, for eco mode, reduced motion and phones that can't run 3D. */
const PEN=(()=>{
  const GZ=17.5, SPOT=6.5, GW=3.66, GH=2.44, DEPTH=2.1, BR=.13;
  const lerp=(a,b,t)=>a+(b-a)*t, clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
  const E_={io:t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2, out:t=>1-Math.pow(1-t,3), in:t=>t*t, back:t=>{ const c=1.9; return 1+(c+1)*Math.pow(t-1,3)+c*Math.pow(t-1,2); }};
  const lowFx=()=>!!(window.ECO&&ECO.active)||matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tr=s=>window.I18N?I18N.t(s):s;
  /* ---- sound: synthesised, nothing to download ---- */
  let AC=null;
  const ac=()=>{ if(SFX.muted) return null; try{ AC=AC||new (window.AudioContext||window.webkitAudioContext)(); if(AC.state==="suspended") AC.resume(); return AC; }catch(e){ return null; } };
  const noise=(a,d)=>{ const b=a.createBuffer(1,Math.max(1,a.sampleRate*d|0),a.sampleRate), x=b.getChannelData(0); for(let i=0;i<x.length;i++) x[i]=Math.random()*2-1; const s=a.createBufferSource(); s.buffer=b; return s; };
  function burst(type,freq,q,peak,att,dur,sweep){ const a=ac(); if(!a) return; const s=noise(a,dur), f=a.createBiquadFilter(), g=a.createGain(), t=a.currentTime;
    f.type=type; f.frequency.setValueAtTime(freq,t); if(sweep) f.frequency.linearRampToValueAtTime(sweep,t+dur); f.Q.value=q;
    g.gain.setValueAtTime(0.0001,t); g.gain.linearRampToValueAtTime(peak,t+att); g.gain.exponentialRampToValueAtTime(.0001,t+dur); s.connect(f).connect(g).connect(a.destination); s.start(); }
  const SND={
    roar:(lv=1)=>burst("bandpass",850,.5,.32*lv,.18,2.6,1200),
    groan:()=>burst("lowpass",650,.7,.22,.25,1.7,220),
    net:()=>burst("highpass",2600,.7,.22,.005,.45),
    thud:()=>burst("lowpass",180,1,.5,.005,.35),
    kick(){ const a=ac(); if(!a) return; const o=a.createOscillator(), g=a.createGain(), t=a.currentTime; o.frequency.setValueAtTime(150,t); o.frequency.exponentialRampToValueAtTime(38,t+.16); g.gain.setValueAtTime(.7,t); g.gain.exponentialRampToValueAtTime(.001,t+.2); o.connect(g).connect(a.destination); o.start(t); o.stop(t+.22); burst("highpass",1800,.5,.12,.002,.08); },
    whistle(){ const a=ac(); if(!a) return; const t=a.currentTime; [[0,.32],[.42,.75]].forEach(([s,e])=>{ const o=a.createOscillator(), l=a.createOscillator(), lg=a.createGain(), g=a.createGain();
      o.frequency.value=2950; l.frequency.value=32; lg.gain.value=140; l.connect(lg).connect(o.frequency); g.gain.setValueAtTime(0,t+s); g.gain.linearRampToValueAtTime(.09,t+s+.02); g.gain.setValueAtTime(.09,t+e-.04); g.gain.linearRampToValueAtTime(0,t+e);
      o.connect(g).connect(a.destination); o.start(t+s); l.start(t+s); o.stop(t+e+.02); l.stop(t+e+.02); }); },
    clang(){ const a=ac(); if(!a) return; const t=a.currentTime; [523,1187,1873,2790].forEach((fq,i)=>{ const o=a.createOscillator(), g=a.createGain(); o.frequency.value=fq; g.gain.setValueAtTime(.16/(i+1),t); g.gain.exponentialRampToValueAtTime(.0001,t+.9-i*.17); o.connect(g).connect(a.destination); o.start(t); o.stop(t+.92); }); SND.thud(); },
    charge(d){ const a=ac(); if(!a) return; const t=a.currentTime; [55,110,165].forEach(fq=>{ const o=a.createOscillator(), g=a.createGain(); o.type="sawtooth"; o.frequency.setValueAtTime(fq,t); o.frequency.exponentialRampToValueAtTime(fq*5,t+d); g.gain.setValueAtTime(.0001,t); g.gain.linearRampToValueAtTime(.05,t+d); g.gain.linearRampToValueAtTime(0,t+d+.05); o.connect(g).connect(a.destination); o.start(t); o.stop(t+d+.06); }); burst("bandpass",300,.8,.25,d*.9,d+.1,2400); },
    boom(){ const a=ac(); if(!a) return; const o=a.createOscillator(), g=a.createGain(), t=a.currentTime; o.frequency.setValueAtTime(110,t); o.frequency.exponentialRampToValueAtTime(26,t+.7); g.gain.setValueAtTime(.8,t); g.gain.exponentialRampToValueAtTime(.001,t+.8); o.connect(g).connect(a.destination); o.start(t); o.stop(t+.82); burst("lowpass",900,.5,.4,.01,1.1,120); },
    whoosh:(d=1)=>burst("bandpass",500,.9,.22,d*.4,d,1900),
    horn(){ const a=ac(); if(!a) return; const t=a.currentTime; [311,370].forEach(fq=>{ const o=a.createOscillator(), g=a.createGain(); o.type="sawtooth"; o.frequency.value=fq; g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(.05,t+.03); g.gain.setValueAtTime(.05,t+.5); g.gain.linearRampToValueAtTime(0,t+.6); o.connect(g).connect(a.destination); o.start(t); o.stop(t+.62); }); },
    beat(){ const a=ac(); if(!a) return; const t=a.currentTime; [0,.16].forEach((d,i)=>{ const o=a.createOscillator(), g=a.createGain(); o.frequency.value=i?52:60; g.gain.setValueAtTime(.0001,t+d); g.gain.linearRampToValueAtTime(.35,t+d+.02); g.gain.exponentialRampToValueAtTime(.0001,t+d+.14); o.connect(g).connect(a.destination); o.start(t+d); o.stop(t+d+.16); }); },
  };
  const FIN=[
    {k:"easy",name:"Easy goal",x:2.5,y:.4,dur:.8,bend:.3,peak:.3,kdir:-1,kdelay:.05,amp:.4,grad:["#ffffff","#cbd5e1"]},
    {k:"wood",name:"Woodwork",dur:.5,peak:2.2,bend:.3,kdir:-1,kdelay:.1,amp:.45,grad:["#bbf7d0","#22c55e"]},
    {k:"chip",name:"Panenka",x:0,y:1.35,dur:1.25,bend:0,peak:3.4,kdir:1,kdelay:-.05,amp:.45,grad:["#dbeafe","#60a5fa","#2563eb"]},
    {k:"wall",name:"Screamer",x:3.25,y:2.15,dur:.95,bend:-3.2,peak:5.2,kdir:1,kdelay:.5,amp:1.15,grad:["#fef3c7","#f97316","#a855f7"]},
    {k:"comet",name:"Comet shot",x:3.3,y:2.2,dur:3.5,kdir:1,kdelay:2.95,amp:1.7,grad:["#fff7cc","#fbbf24","#ef4444"]},
  ];
  const ICO=(()=>{ const f=1.618, n=Math.hypot(1,f), o=[]; for(const a of [-1,1]) for(const b of [-f,f]) o.push([0,a/n,b/n],[a/n,b/n,0],[b/n,0,a/n]); return o; })();
  /* the crew: cut-out faces for the taker and the keeper. If they can't load, drawn heads are used */
  const FACES=[]; const loadFaces=()=>{ if(!FACES.length) [1,2,3,4].forEach(n=>{ const im=new Image(); im.src=`faces/f${n}.webp`; FACES.push(im); }); };
  const faceOk=im=>im&&im.complete&&im.naturalWidth>0;
  function draw(host,opt={}){ loadFaces();
    host.innerHTML=""; host.classList.add("pen");
    const cv=document.createElement("canvas"); cv.className="pen-cv"; cv.setAttribute("aria-hidden","true"); host.appendChild(cv);
    const g=cv.getContext("2d"), LOW=lowFx();
    let W=0,H=0,DPR=1;
    const size=()=>{ W=host.clientWidth||360; H=Math.round(clamp(W*.66,230,460)); DPR=Math.min(LOW?1:2,window.devicePixelRatio||1); cv.width=W*DPR|0; cv.height=H*DPR|0; cv.style.height=H+"px"; };
    size(); const ro=window.ResizeObserver?new ResizeObserver(()=>size()):null; ro&&ro.observe(host);
    const HOME={x:.55,y:1.75,z:0,p:.115,F:1.1}, CHASE={x:0,y:1.6,z:7.1,p:.075,F:1.06},
      WAYS=[{x:9,y:13,z:-16,p:.3,F:.8},{x:-5,y:.5,z:1.5,p:-.03,F:.8},{x:3.5,y:7,z:2,p:.36,F:.9},{x:0,y:1.1,z:13.2,p:-.04,F:.75},{x:-9,y:5,z:-6,p:.2,F:.95}], FLY=WAYS[0];
    const cam=Object.assign({},opt.ready?HOME:FLY); let way=0;
    const S={T:0,slow:1,shake:0,flash:0,flashC:"#fff",tension:0,boost:0,letter:0,dim:0,
      keeper:{x:0,y:0,rot:0,pose:"ready"}, taker:{x:-1.15,z:SPOT-1.5,pose:"stand",ph:0,face:1},
      ball:{x:0,y:BR,z:SPOT,spin:0,held:false,trail:[]}, bus:null, net:null, parts:[], conf:[], flashes:[], ring:null, title:null, banner:null, men:[], oz:SPOT, wood:null, lines:0, impact:0, aura:0, cut:null, eyes:null, vs:null, hero:null, who:[], hot:0, queue:[], beatAt:0};
    const draft=()=>{ const a=(Math.random()*4)|0; S.who=[a,(a+1+(Math.random()*3|0))%4]; }; draft();
    if(!opt.ready){ S.taker={x:-.1,z:SPOT-.3,pose:"crouch",ph:0,face:1}; }
    // stadium: seats are fixed so the crowd doesn't jump around
    const crowd=[], pal=["#ef4444","#f8fafc","#2563eb","#facc15","#22c55e","#1e293b","#f97316","#a855f7"];
    const rows=LOW?8:15, per=LOW?44:84; for(let r=rows-1;r>=0;r--) for(let i=0;i<per;i++){ if(Math.random()<.06) continue; const k=r/(rows-1);
      crowd.push({x:((i+.5+(r%2)*.5)/per*2-1)*38+(Math.random()-.5)*.3,y:1.5+k*11.5,z:26+k*9.5,c:pal[(Math.random()*pal.length)|0],h:["#f1c9a5","#d6a27a","#8d5a3a","#5b3a26"][(Math.random()*4)|0],ph:Math.random()*7,s:.85+Math.random()*.3}); }
    function P(x,y,z){ const dx=x-cam.x, dy=y-cam.y, dz=z-cam.z, cp=Math.cos(cam.p), sp=Math.sin(cam.p), zc=-dy*sp+dz*cp; if(zc<.15) return null;
      const yc=dy*cp+dz*sp, F=cam.F*W; return [W/2+dx*F/zc, H/2-yc*F/zc, F/zc]; }
    const poly=(pts,fill)=>{ const q=pts.map(p=>P(...p)); if(q.some(v=>!v)) return; g.beginPath(); q.forEach((v,i)=>i?g.lineTo(v[0],v[1]):g.moveTo(v[0],v[1])); g.closePath(); g.fillStyle=fill; g.fill(); };
    const line3=(a,b,w,c)=>{ const p=P(...a), q=P(...b); if(!p||!q) return; g.beginPath(); g.moveTo(p[0],p[1]); g.lineTo(q[0],q[1]); g.lineWidth=w; g.strokeStyle=c; g.stroke(); };
    /* ---- net: three planes of points that a shot can push back ---- */
    function netOff(x,y,z){ const n=S.net; if(!n) return [0,0,0]; const u=S.T-n.t; if(u<0||u>2.2) return [0,0,0];
      const d2=(x-n.x)**2+(y-n.y)**2*1.4, a=n.amp*Math.exp(-d2/(n.amp>.9?1.6:.9))*Math.exp(-3.2*u)*Math.cos(u*13-.4);
      return [Math.sign(x)*a*.25*(Math.abs(x)>GW-.01?1:0), y>=GH-.01?a*.2:0, a]; }
    function drawNet(){
      const NX=LOW?14:24, NY=LOW?6:9, NZ=LOW?4:6, col="rgba(255,255,255,.32)", lw=Math.max(.6,W/700);
      const back=(i,j)=>{ const x=-GW+2*GW*i/NX, y=GH*j/NY, o=netOff(x,y,GZ+DEPTH); return [x+o[0],y+o[1]*.3,GZ+DEPTH*(.55+.45*(1-j/NY)*0)+DEPTH*.45*(j/NY)*0+o[2]]; };
      // back panel slopes: top at full depth, bottom a little shallower looks odd, keep it vertical
      g.lineWidth=lw; g.strokeStyle=col;
      for(let j=0;j<=NY;j++){ g.beginPath(); for(let i=0;i<=NX;i++){ const p=P(...back(i,j)); if(!p) continue; i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]); } g.stroke(); }
      for(let i=0;i<=NX;i++){ g.beginPath(); for(let j=0;j<=NY;j++){ const p=P(...back(i,j)); if(!p) continue; j?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]); } g.stroke(); }
      // roof and sides
      for(let k=0;k<=NZ;k++){ const z=GZ+DEPTH*k/NZ; g.beginPath(); for(let i=0;i<=NX;i++){ const x=-GW+2*GW*i/NX, o=netOff(x,GH,z), p=P(x,GH+o[1]*k/NZ,z+o[2]*k/NZ); if(!p) continue; i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]); } g.stroke();
        for(const sx of [-GW,GW]){ g.beginPath(); for(let j=0;j<=NY;j++){ const y=GH*j/NY, o=netOff(sx,y,z), p=P(sx+o[0]*k/NZ,y,z+o[2]*k/NZ); if(!p) continue; j?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]); } g.stroke(); } }
      for(let i=0;i<=NX;i++){ const x=-GW+2*GW*i/NX; line3([x,GH,GZ],back(i,NY),lw,col); }
      for(const sx of [-GW,GW]) for(let j=0;j<=NY;j++){ const y=GH*j/NY; line3([sx,y,GZ],back(sx<0?0:NX,j),lw,col); }
    }
    function drawGoalFrame(){
      const w=Math.max(2,(P(0,0,GZ)||[0,0,0])[2]*.12);
      const post=(x)=>{ line3([x,0,GZ],[x,GH,GZ],w,"#f8fafc"); line3([x+.02,0,GZ],[x+.02,GH,GZ],w*.35,"rgba(148,163,184,.8)"); };
      let wob=0; if(S.wood){ const u=S.T-S.wood; if(u<.7) wob=Math.sin(u*70)*W*.007*Math.exp(-u*6); } g.save(); g.translate(wob,wob*.6);
      g.lineCap="round"; post(-GW); post(GW); line3([-GW,GH,GZ],[GW,GH,GZ],w,"#f8fafc"); line3([-GW,GH-.03,GZ],[GW,GH-.03,GZ],w*.3,"rgba(148,163,184,.8)");
      line3([-GW,0,GZ],[-GW,0,GZ+DEPTH],w*.4,"#e2e8f0"); line3([GW,0,GZ],[GW,0,GZ+DEPTH],w*.4,"#e2e8f0"); g.restore();
    }
    /* ---- background: sky, floodlights, stands, crowd, LED boards ---- */
    function drawStadium(){
      const sky=g.createLinearGradient(0,0,0,H*.5); sky.addColorStop(0,"#050816"); sky.addColorStop(1,"#1a1640"); g.fillStyle=sky; g.fillRect(0,0,W,H);
      if(cam.y>4||cam.p<-.05){ g.fillStyle="#fff"; for(let i=0;i<70;i++){ const p=P((i*37%80-40)*4,30+(i*53%60)*2,150); if(p&&p[1]<H){ g.globalAlpha=.4+.5*Math.abs(Math.sin(S.T*2+i)); g.fillRect(p[0],p[1],1.6,1.6); } } g.globalAlpha=1; }
      // stands
      poly([[-60,0,25],[60,0,25],[60,14,36],[-60,14,36]],"#0b1020");
      poly([[-60,13.5,35.5],[60,13.5,35.5],[60,15.5,33],[-60,15.5,33]],"#111827");
      const now=S.T, flick=LOW?0:1;
      for(const s of crowd){ const jump=S.boost>.05?Math.abs(Math.sin(now*7+s.ph))*.55*S.boost:Math.max(0,Math.sin(now*1.6-s.x*.16)-.93)*5*flick; const p=P(s.x,s.y+jump,s.z); if(!p||p[0]<-6||p[0]>W+6||p[1]<-8||p[1]>H) continue;
        const u=p[2]*.42*s.s; g.globalAlpha=clamp(.6+S.boost*.4+.1*Math.sin(now*2+s.ph)*flick,.3,1); g.fillStyle=s.c; g.fillRect(p[0]-u*.55,p[1]-u,u*1.1,u*1.5);
        if(S.boost>.3){ g.fillRect(p[0]-u*.75,p[1]-u*2,u*.3,u*1.2); g.fillRect(p[0]+u*.45,p[1]-u*2,u*.3,u*1.2); }
        g.fillStyle=s.h; g.fillRect(p[0]-u*.35,p[1]-u*1.75,u*.7,u*.75); }
      g.globalAlpha=1;
      // camera flashes in the crowd
      if(!LOW&&Math.random()<.08+S.boost*.6){ const s=crowd[(Math.random()*crowd.length)|0]; S.flashes.push({x:s.x,y:s.y,z:s.z,t:0}); }
      S.flashes=S.flashes.filter(f=>(f.t+=1/60)<.18); g.globalCompositeOperation="lighter";
      for(const f of S.flashes){ const p=P(f.x,f.y,f.z); if(!p) continue; const r=p[2]*.9*(1-f.t/.18); const gr=g.createRadialGradient(p[0],p[1],0,p[0],p[1],r); gr.addColorStop(0,"rgba(255,255,255,.95)"); gr.addColorStop(1,"rgba(255,255,255,0)"); g.fillStyle=gr; g.fillRect(p[0]-r,p[1]-r,r*2,r*2); }
      // floodlights
      for(const sx of [-1,1]){ const lx=W/2+sx*W*.46, ly=H*.04; const gr=g.createRadialGradient(lx,ly,0,lx,ly,W*.35); gr.addColorStop(0,"rgba(255,250,230,.55)"); gr.addColorStop(.15,"rgba(255,250,230,.18)"); gr.addColorStop(1,"rgba(255,250,230,0)"); g.fillStyle=gr; g.fillRect(0,0,W,H*.8);
        g.fillStyle="#fffbe6"; for(let i=0;i<4;i++) for(let j=0;j<2;j++) g.fillRect(lx-W*.03+i*W*.016,ly-H*.012+j*H*.018,W*.011,H*.012); }
      g.globalCompositeOperation="source-over";
    }
    function drawBoards(){
      const a=P(-40,0,22), b=P(40,1.05,22); if(!a||!b) return; const y0=b[1], y1=a[1], hh=y1-y0; const gr=g.createLinearGradient(0,y0,0,y1); gr.addColorStop(0,"#111c33"); gr.addColorStop(1,"#020617"); g.fillStyle=gr; g.fillRect(0,y0,W,hh);
      const msg=S.title?`${S.title.text}   ★   `:"MATCHDAY ARCADE   ★   DEEP CUT   ★   ", fs=Math.max(6,hh*.74); g.font=`800 ${fs}px "Big Shoulders Display",Impact,sans-serif`; g.textBaseline="middle"; g.textAlign="left";
      const tw=g.measureText(msg).width, off=-((S.T*fs*3)%tw), hue=S.title?S.title.grad[1]:"#22d3ee"; g.fillStyle=hue; g.shadowColor=hue; g.shadowBlur=LOW?0:hh*.6;
      for(let x=off;x<W;x+=tw) g.fillText(msg,x,y0+hh/2); g.shadowBlur=0;
      // glow on the grass
      const rl=g.createLinearGradient(0,y1,0,y1+hh*1.6); g.globalAlpha=.22; rl.addColorStop(0,hue); rl.addColorStop(1,"rgba(0,0,0,0)"); g.fillStyle=rl; g.fillRect(0,y1,W,hh*1.6); g.globalAlpha=1;
    }
    function drawPitch(){
      const hz=P(0,0,22); const top=hz?Math.min(H,hz[1]):H; if(top>=H) return;
      const gr=g.createLinearGradient(0,top,0,H); gr.addColorStop(0,"#0c3b1c"); gr.addColorStop(.35,"#17682f"); gr.addColorStop(1,"#1f8a3c"); g.fillStyle=gr; g.fillRect(0,top,W,H-top);
      for(let z=Math.max(-70,Math.ceil((cam.z+.6)/2.2)*2.2),k=Math.round(z/2.2);z<21;z+=2.2,k++) if(k&1) poly([[-40,0,z],[40,0,z],[40,0,z+2.2],[-40,0,z+2.2]],"rgba(255,255,255,.075)");
      // floodlight pools
      g.globalCompositeOperation="lighter"; const sp=P(0,0,GZ-3); if(sp){ const r=W*.5, rg=g.createRadialGradient(sp[0],sp[1],0,sp[0],sp[1],r); rg.addColorStop(0,"rgba(190,255,200,.12)"); rg.addColorStop(1,"rgba(0,0,0,0)"); g.fillStyle=rg; g.fillRect(0,0,W,H); } g.globalCompositeOperation="source-over";
      const lw=Math.max(1,W/260), L="rgba(255,255,255,.85)";
      line3([-30,0,GZ],[30,0,GZ],lw,L); // goal line
      const box=(d,hw)=>{ const zn=Math.max(GZ-d,cam.z+.8); line3([-hw,0,GZ],[-hw,0,zn],lw,L); line3([hw,0,GZ],[hw,0,zn],lw,L); line3([-hw,0,GZ-d],[hw,0,GZ-d],lw,L); };
      box(5.5,9.16); box(16.5,20.16);
      g.beginPath(); let first=true; for(let a=-.93;a<=.93;a+=.06){ const p=P(Math.sin(a)*9.15,0,SPOT-Math.cos(a)*9.15+0); if(p&&GZ-16.5>SPOT-Math.cos(a)*9.15){ first?g.moveTo(p[0],p[1]):g.lineTo(p[0],p[1]); first=false; } } g.lineWidth=lw; g.strokeStyle=L; g.stroke();
      if(cam.z<-6){ line3([-34,0,-35],[34,0,-35],lw,L); for(const sx of [-34,34]) line3([sx,0,GZ],[sx,0,Math.max(-70,cam.z+.8)],lw,L);
        g.beginPath(); let pen=0; for(let a=0;a<=6.35;a+=.12){ const q=P(Math.sin(a)*9.15,0,-35+Math.cos(a)*9.15); if(!q||q[2]>W){ pen=0; continue; } pen?g.lineTo(q[0],q[1]):g.moveTo(q[0],q[1]); pen=1; } g.stroke(); }
      const s=P(0,0,SPOT); if(s&&!(S.ball.z===SPOT&&S.ball.y<=BR)){ g.fillStyle=L; g.beginPath(); g.ellipse(s[0],s[1],s[2]*.11,s[2]*.04,0,0,7); g.fill(); }
    }
    /* ---- people: limbs as thick lines between projected joints ---- */
    function figure(rx,ry,z,rot,J,kit,back){
      const c=Math.cos(rot), s=Math.sin(rot), hip=J.hip;
      const at=([x,y])=>{ const dx=x-hip[0], dy=y-hip[1]; return P(rx+hip[0]+dx*c-dy*s, ry+hip[1]+dx*s+dy*c, z); };
      const sc=(P(rx,ry,z)||[0,0,40])[2];
      if(z-cam.z<.9) return;
      const cap=(a,b,w0,w1,col)=>{ const p=at(a), q=at(b); if(!p||!q) return; const an=Math.atan2(q[1]-p[1],q[0]-p[0]), r0=w0*sc/2, r1=w1*sc/2; g.beginPath(); g.arc(p[0],p[1],r0,an+Math.PI/2,an-Math.PI/2); g.arc(q[0],q[1],r1,an-Math.PI/2,an+Math.PI/2); g.closePath(); g.fillStyle=col; g.fill(); };
      const mid=(a,b,k)=>[lerp(a[0],b[0],k),lerp(a[1],b[1],k)];
      const sh=P(rx+hip[0],0,z); if(sh){ for(const dx of [-.55,.55]){ g.fillStyle="rgba(0,0,0,.2)"; g.beginPath(); g.ellipse(sh[0]+dx*sc*.7,sh[1],sc*.75,sc*.075,dx*.06,0,7); g.fill(); } }
      // legs: skin thigh under the shorts, sock, boot
      for(const [k,f,sx] of [["lk","lf",-1],["rk","rf",1]]){ const h=[hip[0]+sx*.095,hip[1]-.02]; cap(h,J[k],.19,.125,kit.skin); cap(J[k],J[f],.125,.08,kit.skin); cap(mid(J[k],J[f],.22),J[f],.135,.09,kit.socks); cap(mid(J[k],J[f],.22),mid(J[k],J[f],.3),.14,.135,kit.trim);
        cap([J[f][0],J[f][1]+.02],[J[f][0]+(back?0:sx*.07),J[f][1]-.005],.11,.1,kit.boot); cap(h,mid(h,J[k],.62),.22,.215,kit.shorts); }
      const N=J.neck, ax=N[0]-hip[0], ay=N[1]-hip[1], L_=Math.hypot(ax,ay)||1, ux=ax/L_, uy=ay/L_, pt=(k,w)=>at([hip[0]+ux*L_*k+uy*w,hip[1]+uy*L_*k-ux*w]);
      const T_=[pt(-.08,-.17),pt(.42,-.165),pt(.86,-.235),pt(1.0,-.1),pt(1.0,.1),pt(.86,.235),pt(.42,.165),pt(-.08,.17)];
      // arms behind the shirt
      for(const [e,h,sx] of [["le","lh",-1],["re","rh",1]]){ const sd=[hip[0]+ux*L_*.88+uy*sx*.2,hip[1]+uy*L_*.88-ux*sx*.2]; cap(sd,J[e],.13,.095,kit.skin); cap(J[e],J[h],.095,.07,kit.skin); cap(sd,mid(sd,J[e],.68),.155,.15,kit.shirt); cap(mid(sd,J[e],.6),mid(sd,J[e],.7),.155,.152,kit.trim); if(kit.glove) cap(mid(J[e],J[h],.82),J[h],.12,.19,kit.glove); }
      if(T_.every(Boolean)){ g.beginPath(); g.moveTo(T_[0][0],T_[0][1]); for(let i=1;i<T_.length;i++) g.lineTo(T_[i][0],T_[i][1]); g.closePath(); const gr=g.createLinearGradient(T_[2][0],T_[2][1],T_[5][0],T_[5][1]); gr.addColorStop(0,kit.dark); gr.addColorStop(.3,kit.shirt); gr.addColorStop(.7,kit.shirt); gr.addColorStop(1,kit.dark); g.fillStyle=gr; g.lineJoin="round"; g.lineWidth=sc*.03; g.strokeStyle=gr; g.fill(); g.stroke(); }
      cap(N,mid(N,J.head,.55),.11,.1,kit.skin);
      const hd=at(J.head), up=at([J.head[0],J.head[1]+.2]), fc=kit.face!=null?FACES[S.who[kit.face]]:null, bob=kit.bob||1; if(hd&&up&&fc&&!back&&faceOk(fc)){ const an=Math.atan2(up[1]-hd[1],up[0]-hd[0])+Math.PI/2, fh=sc*.3*bob, fw=fh*fc.naturalWidth/fc.naturalHeight; g.save(); g.translate(hd[0],hd[1]); g.rotate(an); g.imageSmoothingQuality="high"; g.drawImage(fc,-fw/2,sc*.17-fh,fw,fh); g.restore(); }
      else if(hd&&up){ const an=Math.atan2(up[1]-hd[1],up[0]-hd[0])+Math.PI/2; g.save(); g.translate(hd[0],hd[1]); g.rotate(an); if(back&&fc){ g.translate(0,-sc*.05); g.scale(1.45,1.45); }
        g.fillStyle=kit.skin; g.beginPath(); g.ellipse(0,0,sc*.095,sc*.125,0,0,7); g.fill(); g.beginPath(); g.ellipse(-sc*.095,sc*.01,sc*.02,sc*.035,0,0,7); g.ellipse(sc*.095,sc*.01,sc*.02,sc*.035,0,0,7); g.fill();
        g.fillStyle=kit.hair; g.beginPath(); if(back) g.ellipse(0,-sc*.02,sc*.102,sc*.115,0,0,7); else g.ellipse(0,-sc*.045,sc*.102,sc*.09,0,Math.PI,2*Math.PI); g.fill();
        if(!back&&sc>22){ g.fillStyle="#111"; for(const e of [-1,1]){ g.beginPath(); g.arc(e*sc*.035,sc*.005,Math.max(.6,sc*.012),0,7); g.fill(); } } g.restore(); }
      if(back&&kit.num){ const a=pt(.45,0), b=pt(.8,0); if(a&&b){ g.save(); g.translate(a[0],a[1]); g.rotate(Math.atan2(b[1]-a[1],b[0]-a[0])+Math.PI/2); g.fillStyle="#fff"; g.font=`900 ${sc*.27}px "Big Shoulders Display",Impact,sans-serif`; g.textAlign="center"; g.textBaseline="middle"; g.fillText(kit.num,0,0); g.font=`700 ${sc*.075}px "Barlow Condensed",sans-serif`; g.fillText(kit.name,0,-sc*.175); g.restore(); } }
    }
    const KEEPER={face:1,bob:2.5,dark:"#7fae00",trim:"#111827",shirt:"#c6ff1a",shorts:"#111827",socks:"#c6ff1a",boot:"#0f172a",skin:"#d6a27a",hair:"#1f130b",glove:"#f8fafc"};
    const TAKER={face:0,bob:2.2,dark:"#8f1414",trim:"#f8fafc",shirt:"#dc2626",shorts:"#f8fafc",socks:"#dc2626",boot:"#111",skin:"#c98d62",hair:"#140c06",num:"10",name:"ARCADE"};
    function keeperJ(k){ const t=S.T;
      if(k.pose==="dive") return {hip:[0,.9],neck:[0,1.45],head:[0,1.68],le:[-.18,1.75],lh:[-.12,2.05],re:[.18,1.75],rh:[.12,2.05],lk:[-.12,.48],lf:[-.08,.02],rk:[.14,.5],rf:[.2,.05]};
      if(k.pose==="catch") return {hip:[0,.82],neck:[0,1.36],head:[0,1.6],le:[-.25,1.2],lh:[-.05,1.18],re:[.25,1.2],rh:[.05,1.18],lk:[-.25,.42],lf:[-.32,0],rk:[.25,.42],rf:[.32,0]};
      if(k.pose==="cheer"){ const b=Math.abs(Math.sin(t*9))*.12; return {hip:[0,.95+b],neck:[0,1.5+b],head:[0,1.73+b],le:[-.32,1.8+b],lh:[-.38,2.15+b],re:[.32,1.8+b],rh:[.38,2.15+b],lk:[-.15,.48+b],lf:[-.18,b],rk:[.15,.48+b],rf:[.18,b]}; }
      const b=Math.abs(Math.sin(t*4.2))*.05*(1+S.tension), w=Math.sin(t*2.1)*.04;
      return {hip:[0,.82-b],neck:[w,1.34-b],head:[w,1.58-b],le:[-.42,1.22-b],lh:[-.6,1.05-b],re:[.42,1.22-b],rh:[.6,1.05-b],lk:[-.3,.42-b*.5],lf:[-.38,0],rk:[.3,.42-b*.5],rf:[.38,0]}; }
    const RIVAL={dark:"#122a6b",trim:"#facc15",shirt:"#2563eb",shorts:"#0f1f4d",socks:"#2563eb",boot:"#0b1020",skin:"#b97f56",hair:"#120b06"}, SKINS=["#d6a27a","#8d5a3a","#c98d62","#f1c9a5"];
    const MATE=Object.assign({},TAKER,{name:"",face:null});
    function manJ(m){ const j=m.jump||0, br=Math.sin(S.T*2.2+m.ph)*.015;
      if(m.pose==="wall") return {hip:[0,.95+j],neck:[0,1.48+j],head:[0,1.71+j],le:[-.26,1.18+j],lh:[-.04,.88+j],re:[.26,1.18+j],rh:[.04,.86+j],lk:[-.1,.5+j],lf:[-.1,j*(j>.02?.8:1)],rk:[.1,.5+j],rf:[.1,j*(j>.02?.8:1)]};
      if(m.pose==="gasp") return {hip:[0,.93],neck:[0,1.46],head:[0,1.68],le:[-.34,1.5],lh:[-.13,1.74],re:[.34,1.5],rh:[.13,1.74],lk:[-.15,.48],lf:[-.2,0],rk:[.15,.48],rf:[.2,0]};
      return {hip:[0,.92],neck:[0,1.45+br],head:[0,1.68+br],le:[-.3,1.18],lh:[-.36,.95],re:[.3,1.18],rh:[.36,.95],lk:[-.16,.47],lf:[-.22,0],rk:[.16,.47],rf:[.22,0]}; }
    const drawMan=m=>figure(m.x,0,m.z,0,manJ(m),m.kit,m.back);
    function takerJ(t){ const ph=t.ph;
      if(t.pose==="run"||t.pose==="walk"){ const a=Math.sin(ph), l=t.pose==="run"?1:.55;
        return {hip:[0,.95],neck:[0,1.48],head:[0,1.7],le:[-.24,1.2-a*.08*l],lh:[-.22-a*.1*l,.98-a*.1*l],re:[.24,1.2+a*.08*l],rh:[.22+a*.1*l,.98+a*.1*l],
          lk:[-.12,.5+Math.max(0,a)*.18*l],lf:[-.13,Math.max(0,a)*.32*l],rk:[.12,.5+Math.max(0,-a)*.18*l],rf:[.13,Math.max(0,-a)*.32*l]}; }
      if(t.pose==="kick") return {hip:[0,.95],neck:[-.08,1.46],head:[-.1,1.67],le:[-.45,1.25],lh:[-.62,1.18],re:[.36,1.3],rh:[.52,1.38],lk:[-.12,.5],lf:[-.15,0],rk:[.2,.55],rf:[.26,.42]};
      if(t.pose==="cheer"){ const b=Math.abs(Math.sin(S.T*8))*.1; return {hip:[0,.95+b],neck:[0,1.48+b],head:[0,1.7+b],le:[-.3,1.75+b],lh:[-.35,2.08+b],re:[.3,1.75+b],rh:[.35,2.08+b],lk:[-.13,.5+b],lf:[-.15,b],rk:[.13,.5+b],rf:[.15,b]}; }
      if(t.pose==="wind") return {hip:[0,.9],neck:[-.12,1.42],head:[-.15,1.63],le:[-.5,1.4],lh:[-.78,1.55],re:[.34,1.2],rh:[.6,1.08],lk:[-.16,.46],lf:[-.12,0],rk:[.28,.62],rf:[.5,.95]};
      if(t.pose==="crouch") return {hip:[0,.62],neck:[0,1.1],head:[0,1.3],le:[-.2,.82],lh:[-.08,.35],re:[.2,.82],rh:[.08,.35],lk:[-.2,.45],lf:[-.15,0],rk:[.2,.45],rf:[.15,0]};
      if(t.pose==="sad") return {hip:[0,.93],neck:[0,1.42],head:[0,1.58],le:[-.2,1.4],lh:[-.08,1.62],re:[.2,1.4],rh:[.08,1.62],lk:[-.12,.49],lf:[-.14,0],rk:[.12,.49],rf:[.14,0]};
      const br=Math.sin(S.T*2)*.012;
      return {hip:[0,.95],neck:[0,1.48+br],head:[0,1.7+br],le:[-.24,1.2],lh:[-.26,.95],re:[.24,1.2],rh:[.26,.95],lk:[-.13,.5],lf:[-.15,0],rk:[.13,.5],rf:[.15,0]}; }
    function drawBall(){
      const b=S.ball, p=P(b.x,b.y,b.z); if(!p) return; const r=Math.max(2.6,p[2]*BR*(b.z>GZ-12?1.35:1));
      const sh=P(b.x,0,b.z); if(sh&&b.y<9){ g.fillStyle=`rgba(0,0,0,${clamp(.45-b.y*.05,.05,.45)})`; g.beginPath(); g.ellipse(sh[0],sh[1],r*(1+b.y*.12),r*.35,0,0,7); g.fill(); }
      const tl=b.trail, n=tl.length;
      if(n>1){ g.globalCompositeOperation="lighter"; g.lineCap="round"; const ribbons=S.fire==="comet"?[0,1,2]:[0];
        for(const rb of ribbons){ let pv=null; for(let i=0;i<n;i++){ const k=(i+1)/n, t=tl[i], w=rb?(1-k)*.9+.12:0, an=t[3]+rb*Math.PI; const c=P(t[0]+Math.cos(an)*w,t[1]+Math.sin(an)*w,t[2]); if(c&&pv&&c[2]<W*1.5){
            g.beginPath(); g.moveTo(pv[0],pv[1]); g.lineTo(c[0],c[1]); g.lineWidth=Math.max(.8,c[2]*BR*(rb?.9:S.fire?3:2)*k); g.strokeStyle=!S.fire?`rgba(255,255,255,${k*.3})`:rb?`rgba(${rb===1?"120,220,255":"255,120,220"},${k*.75})`:`rgba(255,${60+k*170|0},${20+k*60|0},${k*.6})`; g.stroke(); } pv=c; } }
        g.globalCompositeOperation="source-over"; }
      if(S.fire||S.hot){ const big=S.fire==="comet"?5.5:3.6, fl=1+Math.sin(S.T*50)*.12, R=Math.max(r*big,S.fire==="comet"?W*.03:0)*fl*(S.fire?1:S.hot); g.globalCompositeOperation="lighter"; const fg=g.createRadialGradient(p[0],p[1],0,p[0],p[1],R); fg.addColorStop(0,"rgba(255,250,210,1)"); fg.addColorStop(.25,"rgba(255,190,60,.85)"); fg.addColorStop(.6,"rgba(249,80,22,.4)"); fg.addColorStop(1,"rgba(200,20,20,0)"); g.fillStyle=fg; g.fillRect(p[0]-R,p[1]-R,R*2,R*2);
        g.globalCompositeOperation="source-over"; }
      const gr=g.createRadialGradient(p[0]-r*.35,p[1]-r*.35,r*.1,p[0],p[1],r); gr.addColorStop(0,"#ffffff"); gr.addColorStop(.7,"#e5e7eb"); gr.addColorStop(1,"#9ca3af");
      g.fillStyle=gr; g.beginPath(); g.arc(p[0],p[1],r,0,7); g.fill();
      const ca=Math.cos(b.spin), sa=Math.sin(b.spin); g.save(); g.beginPath(); g.arc(p[0],p[1],r,0,7); g.clip(); g.fillStyle="#1f2937";
      for(const [vx,vy,vz] of ICO){ const y=vy*ca-vz*sa, z=vy*sa+vz*ca, x=vx*.95+z*.31, zz=z*.95-vx*.31; if(zz<.05) continue; const an=Math.atan2(y,x), d=Math.hypot(x,y);
        g.save(); g.translate(p[0]+x*r,p[1]+y*r); g.rotate(an); g.scale(Math.max(.25,Math.sqrt(1-Math.min(.98,d*d))),1); g.beginPath(); for(let i=0;i<5;i++){ const t=i*1.2566; g.lineTo(Math.cos(t)*r*.34,Math.sin(t)*r*.34); } g.closePath(); g.fill(); g.restore(); }
      g.restore();
    }
    // after the shot, the one who won it runs up to the camera
    function drawHero(){ const h=S.hero, u=S.T-h.t; if(u<0) return; const e=E_.out(clamp(u/.55)), b=Math.abs(Math.sin(S.T*8))*.07*(h.sad?0:1), dist=2.9, z=cam.z+dist, x=cam.x+lerp(h.side*2.6,h.side*.78,e), yb=cam.y-dist*Math.tan(cam.p)-1.62;
      const J=h.sad?takerJ({pose:"sad"}):{hip:[0,.95+b],neck:[0,1.48+b],head:[0,1.7+b],le:[-.36,1.5+b],lh:[-.5,1.95+b+Math.sin(S.T*14)*.04],re:[.36,1.5+b],rh:[.5,1.95+b-Math.sin(S.T*14)*.04],lk:[-.13,.5+b],lf:[-.15,b],rk:[.13,.5+b],rf:[.15,b]};
      figure(x,yb,z,Math.sin(S.T*5)*.04,J,Object.assign({},h.kit,{bob:2}),false); }
    function drawAura(t){ const f=P(t.x,0,t.z); if(!f) return; const sc=f[2], a=S.aura; g.globalCompositeOperation="lighter";
      for(let l=0;l<3;l++){ const w=sc*(.75-l*.17)*(.7+a*.3), h=sc*(2.7-l*.45)*(.5+a*.5); g.beginPath(); g.moveTo(f[0]-w,f[1]); for(let i=1;i<16;i++){ const u=i/16, tip=i%2, x=f[0]-w+2*w*u+Math.sin(S.T*17+i*1.7)*w*.05, y=f[1]-h*Math.pow(Math.sin(u*Math.PI),.8)*(tip?1:.66)*(1+Math.sin(S.T*23+i*2.3+l)*.13); if(tip) g.quadraticCurveTo(x-w*.09,y+h*.16,x,y); else g.quadraticCurveTo(x-w*.03,y-h*.02,x,y); } g.lineTo(f[0]+w,f[1]); g.closePath();
        const gr=g.createLinearGradient(0,f[1],0,f[1]-h); gr.addColorStop(0,["rgba(239,68,68,.55)","rgba(249,115,22,.5)","rgba(253,224,71,.45)"][l]); gr.addColorStop(1,"rgba(255,80,20,0)"); g.fillStyle=gr; g.fill(); } g.globalCompositeOperation="source-over"; }
    function drawBus(){
      const B=S.bus; if(!B) return; const x0=B.x-4.2, x1=B.x+4.2, z=B.z;
      poly([[x0,.35,z],[x1,.35,z],[x1,3.2,z],[x0,3.2,z]],"#f59e0b");
      poly([[x0,3.2,z],[x1,3.2,z],[x1,3.2,z+2],[x0,3.2,z+2]],"#d97706");
      for(let i=0;i<6;i++){ const a=x0+.5+i*1.25; poly([[a,1.7,z-.01],[a+1,1.7,z-.01],[a+1,2.75,z-.01],[a,2.75,z-.01]],"#7dd3fc"); }
      poly([[x0,1.05,z-.02],[x1,1.05,z-.02],[x1,1.35,z-.02],[x0,1.35,z-.02]],"#1e293b");
      for(const wx of [x0+1.2,x1-1.2]){ const p=P(wx,.38,z-.03); if(p){ g.fillStyle="#0f172a"; g.beginPath(); g.arc(p[0],p[1],p[2]*.42,0,7); g.fill(); g.fillStyle="#94a3b8"; g.beginPath(); g.arc(p[0],p[1],p[2]*.18,0,7); g.fill(); } }
      const t=P(B.x,1.2,z-.03); if(t){ g.fillStyle="#fff"; g.font=`900 ${t[2]*.32}px "Big Shoulders Display",Impact,sans-serif`; g.textAlign="center"; g.textBaseline="middle"; g.fillText("PARK THE BUS",t[0],t[1]-t[2]*.02); }
    }
    function drawParts(dt){
      g.globalCompositeOperation="lighter";
      S.parts=S.parts.filter(p=>(p.life-=dt)>0); for(const p of S.parts){ p.vy-=9.8*dt*(p.g||1); p.x+=p.vx*dt; p.y+=p.vy*dt; p.z+=p.vz*dt; if(p.y<0){ p.y=0; p.vy*=-.3; }
        const q=P(p.x,p.y,p.z); if(!q) continue; const r=Math.max(1,q[2]*p.r); g.globalAlpha=clamp(p.life/p.max); g.fillStyle=p.c; g.fillRect(q[0]-r/2,q[1]-r/2,r,r); }
      g.globalAlpha=1; g.globalCompositeOperation="source-over";
    }
    function drawConf(dt){
      S.conf=S.conf.filter(c=>(c.y+=c.vy*dt)<H+20); for(const c of S.conf){ c.x+=c.vx*dt+Math.sin(S.T*3+c.ph)*.6; c.a+=c.va*dt;
        g.save(); g.translate(c.x,c.y); g.rotate(c.a); g.scale(1,Math.cos(S.T*6+c.ph)); g.fillStyle=c.c; g.fillRect(-c.s/2,-c.s/4,c.s,c.s/2); g.restore(); }
    }
    function drawOverlay(){
      // tension vignette and heartbeat
      const tv=S.tension; const vg=g.createRadialGradient(W/2,H*.55,H*.25,W/2,H*.55,W*.75); vg.addColorStop(0,"rgba(0,0,0,0)"); vg.addColorStop(1,`rgba(${tv>.6?120:0},0,0,${.45+tv*.25})`); g.fillStyle=vg; g.fillRect(0,0,W,H);
      if(S.dim){ g.fillStyle=`rgba(0,0,0,${S.dim})`; g.fillRect(0,0,W,H); }
      if(S.letter){ const h=H*.1*S.letter; g.fillStyle="#000"; g.fillRect(0,0,W,h); g.fillRect(0,H-h,W,h); }
      if(S.hand){ const u=S.T-S.hand.t, a=clamp(u/.12)*clamp((1.7-u)/.4), p=P(S.hand.x,1.55,GZ-.6); if(p&&a>0){ const z=p[2]*(1.05+.35*E_.out(clamp(u/.25))), palm=(w,c)=>{ g.lineCap="round"; g.strokeStyle=g.fillStyle=c; const L=(x0,y0,x1,y1,r)=>{ g.lineWidth=(r+w)*z; g.beginPath(); g.moveTo(x0*z,-y0*z); g.lineTo(x1*z,-y1*z); g.stroke(); };
          for(const f of [[-.42,.2,-.58,.86],[-.15,.3,-.2,1.12],[.14,.3,.18,1.2],[.42,.25,.55,1.02]]) L(...f,.23); L(.4,-.3,.9,.28,.26); L(-.24,-.2,-.24,.2,.62); L(.22,-.2,.22,.2,.62); L(0,-.5,0,-.95,.62); };
          g.save(); g.translate(p[0],p[1]); g.globalAlpha=.30*a; palm(.20,"#ffb300"); g.globalAlpha=.55*a; palm(.07,"#ffd75e"); g.globalAlpha=.75*a; palm(-.05,"#ffb52e"); g.restore(); } }
      if(S.ring){ const r=S.ring, u=(S.T-r.t)/.6; if(u<1){ const p=P(r.x,r.y,r.z); if(p){ g.beginPath(); g.arc(p[0],p[1],p[2]*(.3+u*2.4),0,7); g.lineWidth=p[2]*.12*(1-u); g.strokeStyle=`rgba(255,255,255,${1-u})`; g.stroke(); } } }
      if(S.flash>0){ g.fillStyle=S.flashC; g.globalAlpha=S.flash; g.fillRect(0,0,W,H); g.globalAlpha=1; }
      if(S.lines>0){ const q=P(S.ball.x,S.ball.y,S.ball.z)||[W/2,H/2], n=LOW?26:64; g.fillStyle="#fff"; for(let i=0;i<n;i++){ const a=Math.random()*6.283, r0=W*(.2+Math.random()*.25), w=.006+Math.random()*.016; g.globalAlpha=S.lines*(.12+Math.random()*.35);
          g.beginPath(); g.moveTo(q[0]+Math.cos(a)*r0,q[1]+Math.sin(a)*r0); g.lineTo(q[0]+Math.cos(a-w)*W*1.6,q[1]+Math.sin(a-w)*W*1.6); g.lineTo(q[0]+Math.cos(a+w)*W*1.6,q[1]+Math.sin(a+w)*W*1.6); g.fill(); } g.globalAlpha=1; }
      if(S.eyes){ const u=clamp((S.T-S.eyes.t)/S.eyes.d), a=E_.out(clamp(u/.18)), z=clamp((u-.85)/.15), hh=H*.23*a*(1-z), cy=H*.36; if(hh>1){ g.save(); g.beginPath(); g.moveTo(0,cy-hh+H*.05); g.lineTo(W,cy-hh-H*.05); g.lineTo(W,cy+hh-H*.05); g.lineTo(0,cy+hh+H*.05); g.closePath(); g.strokeStyle="#fde047"; g.lineWidth=W*.012; g.stroke(); g.clip();
          const bg=g.createLinearGradient(0,0,W,0); bg.addColorStop(0,"#7f1d1d"); bg.addColorStop(.5,"#f97316"); bg.addColorStop(1,"#7f1d1d"); g.fillStyle=bg; g.fillRect(0,0,W,H); g.fillStyle="rgba(255,255,255,.35)"; for(let i=0;i<22;i++){ const y=cy+(Math.random()-.5)*H*.5; g.fillRect(Math.random()*W*.6,y,W*(.2+Math.random()*.5),1+Math.random()*2); }
          const fc=FACES[S.who[0]]; if(faceOk(fc)){ const fw=W*(.78+u*.08), fh=fw*fc.naturalHeight/fc.naturalWidth; g.imageSmoothingQuality="high"; g.shadowColor="#000"; g.shadowBlur=LOW?0:20; g.drawImage(fc,W*.5-fw/2+(1-a)*W*.6,cy-fh*.5,fw,fh); g.shadowBlur=0; g.globalCompositeOperation="soft-light"; g.fillStyle="rgba(255,120,20,.55)"; g.fillRect(0,0,W,H); g.globalCompositeOperation="source-over"; }
          else {
          const x=W*.5+(1-a)*W*.6-u*W*.03, e=W*.17; g.fillStyle="#d79a6c"; g.beginPath(); g.moveTo(x-W*.34,cy-H*.3); g.lineTo(x+W*.34,cy-H*.3); g.lineTo(x+W*.29,cy+H*.2); g.lineTo(x,cy+H*.42); g.lineTo(x-W*.29,cy+H*.2); g.fill(); g.fillStyle="#b87a4e"; g.beginPath(); g.moveTo(x,cy+H*.02); g.lineTo(x+W*.028,cy+H*.15); g.lineTo(x-W*.012,cy+H*.15); g.fill();
          for(const d of [-1,1]){ const ex=x+d*e; g.save(); g.translate(ex,cy+H*.02); g.scale(d,1); g.beginPath(); g.moveTo(-W*.085,H*.045); g.quadraticCurveTo(-W*.02,-H*.075,W*.1,-H*.075); g.quadraticCurveTo(W*.09,H*.06,W*.02,H*.075); g.quadraticCurveTo(-W*.05,H*.08,-W*.085,H*.045); g.closePath(); g.fillStyle="#fff"; g.fill(); g.save(); g.clip(); g.fillStyle="#7c2d12"; g.beginPath(); g.ellipse(W*.012,H*.0,W*.036,H*.085,0,0,7); g.fill(); g.fillStyle="#f97316"; g.beginPath(); g.ellipse(W*.012,H*.03,W*.024,H*.04,0,0,7); g.fill(); g.fillStyle="#1c0a03"; g.beginPath(); g.ellipse(W*.012,0,W*.016,H*.045,0,0,7); g.fill(); g.restore();
            g.fillStyle="#fff"; g.beginPath(); g.arc(W*.012-d*W*.014,-H*.03,W*.0095,0,7); g.fill(); g.strokeStyle="#160a05"; g.lineWidth=H*.02; g.lineCap="round"; g.beginPath(); g.moveTo(-W*.088,H*.045); g.quadraticCurveTo(-W*.02,-H*.08,W*.105,-H*.08); g.stroke();
            g.fillStyle="#160a05"; g.beginPath(); g.moveTo(-W*.1,-H*.035); g.lineTo(W*.12,-H*.16); g.lineTo(W*.13,-H*.125); g.lineTo(-W*.08,H*.005); g.fill(); g.restore(); }
          g.fillStyle="#160a05"; for(let i=0;i<9;i++){ const hx=x-W*.36+i*W*.09; g.beginPath(); g.moveTo(hx-W*.06,cy-H*.32); g.lineTo(hx+W*.07,cy-H*.32); g.lineTo(hx+(i%2?W*.035:-W*.01),cy-H*(i%2?.1:.15)); g.fill(); }
          }
          g.restore(); } }
      if(S.vs){ const u=clamp((S.T-S.vs.t)/S.vs.d), a=E_.out(clamp(u/.22)), z=E_.in(clamp((u-.84)/.16)), k=a*(1-z); if(k>.01) for(const side of [0,1]){ const d=side?1:-1, off=(1-k)*W*.62*d, m=W*.5; g.save(); g.translate(off,0); g.beginPath();
          if(side){ g.moveTo(m+W*.07,0); g.lineTo(W*1.7,0); g.lineTo(W*1.7,H); g.lineTo(m-W*.07,H); } else { g.moveTo(-W*.7,0); g.lineTo(m+W*.05,0); g.lineTo(m-W*.09,H); g.lineTo(-W*.7,H); } g.closePath(); g.save(); g.clip();
          const bg=g.createLinearGradient(0,0,0,H); (side?["#d9f99d","#4d7c0f"]:["#f87171","#7f1d1d"]).forEach((c,i)=>bg.addColorStop(i,c)); g.fillStyle=bg; g.fillRect(-W,0,W*3,H); g.strokeStyle="rgba(255,255,255,.22)"; g.lineWidth=W*.006; const cx0=side?W*.77:W*.23; for(let i=0;i<26;i++){ const an=i*.2417+S.T*.4; g.beginPath(); g.moveTo(cx0+Math.cos(an)*W*.2,H*.45+Math.sin(an)*W*.2); g.lineTo(cx0+Math.cos(an)*W,H*.45+Math.sin(an)*W); g.stroke(); }
          const fc=FACES[S.who[side]], fh=H*.74*(1+u*.05), fw=fh*(faceOk(fc)?fc.naturalWidth/fc.naturalHeight:.78), kit=side?KEEPER:TAKER; g.fillStyle=kit.shirt; g.beginPath(); g.ellipse(cx0,H*1.08,W*.24,H*.27,0,0,7); g.fill(); g.fillStyle=kit.dark; g.beginPath(); g.ellipse(cx0,H*.86,W*.07,H*.06,0,0,7); g.fill();
          if(faceOk(fc)){ g.imageSmoothingQuality="high"; g.shadowColor="rgba(0,0,0,.6)"; g.shadowBlur=LOW?0:18; g.drawImage(fc,cx0-fw/2,H*.87-fh,fw,fh); g.shadowBlur=0; } g.restore(); g.restore(); }
        if(k>.6){ const p=E_.back(clamp((u-.16)/.2)); g.save(); g.translate(W/2,H*.5); g.scale(p,p); g.rotate(-.1); g.textAlign="center"; g.textBaseline="middle"; g.font=`900 ${W*.13}px "Big Shoulders Display",Impact,sans-serif`; g.lineJoin="round"; g.lineWidth=W*.022; g.strokeStyle="#050816"; g.strokeText("VS",0,0); g.fillStyle="#fde047"; g.fillText("VS",0,0); g.restore(); } }
      if(S.impact>0){ const q=P(S.ball.x,S.ball.y,S.ball.z)||[W/2,H/2]; g.fillStyle="#fff"; g.fillRect(0,0,W,H); g.fillStyle="#0a0a0a"; for(let i=0;i<46;i++){ const a=i*.1366+Math.random()*.08, w=.012+Math.random()*.035, r0=W*(.09+Math.random()*.12); g.beginPath(); g.moveTo(q[0]+Math.cos(a)*r0,q[1]+Math.sin(a)*r0); g.lineTo(q[0]+Math.cos(a-w)*W*2,q[1]+Math.sin(a-w)*W*2); g.lineTo(q[0]+Math.cos(a+w)*W*2,q[1]+Math.sin(a+w)*W*2); g.fill(); } }
      if(S.cut){ const u=(S.T-S.cut.t)/S.cut.d; if(u<1){ const x=lerp(-W*1.7,W*1.7,E_.io(clamp(u))); g.save(); g.transform(1,0,-.35,1,H*.17,0); g.fillStyle=S.cut.c; g.fillRect(x-W*.85-W*.05,0,W*1.8,H); g.fillStyle="#050816"; g.fillRect(x-W*.8,0,W*1.6,H); g.restore();
          g.globalAlpha=clamp(1-Math.abs(u-.5)*3.2); g.textAlign="center"; g.textBaseline="middle"; g.font=`900 ${W*.1}px "Big Shoulders Display",Impact,sans-serif`; g.fillStyle="#fff"; g.fillText(S.cut.text,W/2,H*.46); g.font=`800 ${W*.05}px "Barlow Condensed",sans-serif`; g.fillStyle=S.cut.c; g.fillText(S.cut.sub,W/2,H*.62); g.globalAlpha=1; } else S.cut=null; }
      const bn=S.banner; if(bn){ const u=S.T-bn.t, a=clamp(u/.25)*clamp((bn.d-u)/.3); if(a>0){ g.globalAlpha=a; g.textAlign="center"; g.textBaseline="middle";
          g.font=`800 ${W*.035}px "Barlow Condensed",sans-serif`; g.fillStyle="#a7f3d0"; g.fillText(bn.sub,W/2,H*.78-W*.075);
          g.font=`900 ${W*.1}px "Big Shoulders Display",Impact,sans-serif`; g.fillStyle="#fff"; g.shadowColor="#22d3ee"; g.shadowBlur=LOW?0:20; g.fillText(bn.text,W/2+(1-E_.out(clamp(u/.4)))*-W*.3,H*.78); g.shadowBlur=0; g.globalAlpha=1; } }
      const T=S.title; if(T){ const u=S.T-T.t; if(u>0){ const k=E_.back(clamp(u/.45)), fs=W*(T.big?.15:.12)*(T.text.length>12?.75:1);
          g.save(); g.translate(W/2,H*.8); g.scale(k,k); g.rotate(Math.sin(u*2)*.015); g.textAlign="center"; g.textBaseline="middle"; g.font=`900 ${fs}px "Big Shoulders Display",Impact,sans-serif`;
          const lg=g.createLinearGradient(0,-fs/2,0,fs/2); T.grad.forEach((c,i)=>lg.addColorStop(i/(T.grad.length-1),c));
          if(!LOW){ g.shadowColor=T.grad[T.grad.length-1]; g.shadowBlur=30+Math.sin(u*8)*10; }
          g.lineWidth=fs*.09; g.strokeStyle="rgba(2,6,23,.85)"; g.lineJoin="round"; g.strokeText(T.text,0,0); g.fillStyle=lg; g.fillText(T.text,0,0); g.shadowBlur=0;
          if(T.sub){ g.font=`800 ${fs*.32}px "Barlow Condensed",sans-serif`; g.lineWidth=fs*.05; g.strokeText(T.sub,0,fs*.62); g.fillStyle="#fff"; g.fillText(T.sub,0,fs*.62); }
          g.restore(); } }
    }
    /* ---- scripts ---- */
    const run=(dur,fn)=>new Promise(res=>{ S.queue.push({t0:null,dur,fn,res}); });
    function step(dt){
      const q=S.queue[0]; if(!q) return; if(q.t0==null) q.t0=S.T; const u=S.T-q.t0;
      q.fn(clamp(u/q.dur),u,dt); if(u>=q.dur){ S.queue.shift(); q.res(); }
    }
    function burstGrass(x,z,n){ for(let i=0;i<n;i++) S.parts.push({x,y:.05,z,vx:(Math.random()-.5)*2,vy:1+Math.random()*2.5,vz:(Math.random()-.2)*2,r:.035,c:Math.random()<.5?"#4ade80":"#166534",life:.7,max:.7}); }
    function confetti(colors,n){ for(let i=0;i<n;i++) S.conf.push({x:Math.random()*W,y:-20-Math.random()*H*.6,vx:(Math.random()-.5)*40,vy:H*(.35+Math.random()*.5),a:Math.random()*6,va:(Math.random()-.5)*10,s:W*(.012+Math.random()*.012),c:colors[i%colors.length],ph:Math.random()*6}); }
    async function intro(o={}){
      const D=LOW?.5:way?1.7:2.8; if(!LOW) Object.assign(cam,WAYS[way%WAYS.length]); way++; const from=Object.assign({},cam);
      S.banner={text:o.text||"",sub:tr(o.sub||""),t:S.T+(LOW?0:D*.45),d:LOW?.9:1.5};
      await run(D,(k,u)=>{ const e=E_.io(clamp(k/.8)); for(const key in HOME) cam[key]=lerp(from[key],HOME[key],e);
        const tk=S.taker; if(k<.18){ tk.pose="crouch"; } else { const w=clamp((k-.18)/.6); tk.pose=w<1?"walk":"stand"; tk.ph+=.16; tk.front=k<.7; tk.x=lerp(-.1,-1.15,E_.io(w)); tk.z=lerp(SPOT-.3,SPOT-1.5,E_.io(w)); }
        if(!S.wh&&k>.72){ S.wh=1; SND.whistle(); } });
      S.wh=0; S.taker.pose="stand"; S.taker.front=false; Object.assign(cam,HOME);
    }
    const rnd=(a,b)=>a+Math.random()*(b-a);
    const homeAt=oz=>Object.assign({},HOME,{z:HOME.z+oz-SPOT});
    function place(oz){ S.oz=oz; S.ball.x=0; S.ball.y=BR; S.ball.z=oz; S.taker.x=-1.15; S.taker.z=oz-1.5; S.taker.pose="stand"; Object.assign(cam,homeAt(oz)); }
    async function cutTo(text,sub,c,setup){ const d=LOW?.5:1; S.cut={t:S.T,d,text:tr(text),sub,c}; SND.whoosh(.7); let done=false; await run(d,k=>{ if(!done&&k>=.5){ done=true; setup(); } }); if(!done) setup(); }
    const pushTrail=(b,n)=>{ b.trail.push([b.x,b.y,b.z,S.T*13]); while(b.trail.length>n) b.trail.shift(); };
    const embers=(b,n,pw=1)=>{ if(LOW) return; for(let i=0;i<n;i++) S.parts.push({x:b.x+rnd(-.1,.1),y:b.y+rnd(-.1,.1),z:b.z,vx:rnd(-1,1)*pw,vy:rnd(-.6,1)*pw,vz:rnd(-2,0)*pw,r:rnd(.05,.12),c:["#fb923c","#fde047","#ef4444"][(Math.random()*3)|0],life:.45,max:.45,g:-.15}); };
    function boom(b,n){ for(let i=0;i<n;i++){ const a=rnd(0,6.28), v=rnd(2,9); S.parts.push({x:b.x,y:b.y,z:GZ+.2,vx:Math.cos(a)*v,vy:Math.sin(a)*v+2,vz:rnd(-7,1),r:rnd(.06,.16),c:["#fb923c","#fde047","#ef4444","#fff7cc"][(Math.random()*4)|0],life:rnd(.5,1.2),max:1.2,g:.7}); } }
    async function shoot(o){
      // o: {tier} | {kind:"saved"|"bus"}, plus sub
      const kind=o.kind||"goal", F=kind==="goal"?FIN[o.tier]:null, K=F?F.k:kind, dir=Math.random()<.5?-1:1, big=K==="wall"||K==="comet", b=S.ball;
      S.tension=0; S.banner=null;
      /* a free kick and the long shot are taken from somewhere else on the pitch */
      if(K==="wall") await cutTo("FREE KICK","25 m","#f97316",()=>{ place(GZ-25); S.taker.x=-1.35; S.taker.z=S.oz-1.7; const wz=S.oz+9.15; S.men=[];
        for(let i=0;i<5;i++) S.men.push({x:dir*1.1+(i-2)*.52,z:wz+Math.abs(i-2)*.02,kit:Object.assign({},RIVAL,{skin:SKINS[i%4]}),pose:"wall",ph:i,back:false,jump:0,wall:1});
        [[-dir*5,8],[dir*7,10],[-dir*8.5,12.5]].forEach(([x,z],i)=>S.men.push({x,z,kit:i%2?RIVAL:MATE,pose:"stand",ph:i*2,back:!(i%2)})); });
      if(K==="comet") await cutTo("FROM MIDFIELD","48 m","#ef4444",()=>{ place(GZ-48); S.men=[]; const spots=[[-4.2,7],[3.6,9],[-9,13],[8.5,15],[-2.4,18],[5.4,22],[-7,25],[1.9,28],[11,27],[-12,30],[-3.6,32],[6.5,34],[-11,40],[10.5,41]];
        spots.forEach(([x,d],i)=>S.men.push({x,z:S.oz+d,kit:i%3===1?MATE:Object.assign({},RIVAL,{skin:SKINS[i%4]}),pose:"stand",ph:i*1.3,back:i%3===1})); });
      const oz=S.oz, home=homeAt(oz), from={x:S.taker.x,z:S.taker.z};
      if(kind==="bus"){ S.bus={x:26,z:12.4}; SND.horn(); }
      if(K==="comet"&&!LOW){ S.vs={t:S.T,d:1.25}; SND.whoosh(.6); await run(1.25,()=>{}); S.vs=null; }
      if(K==="comet"){ // power up: aura, embers sucked into the ball, then the eyes
        const D=LOW?.4:1.25; SND.charge(D+(LOW?0:.8)); S.taker.pose="stand";
        await run(D,k=>{ S.aura=k; S.hot=k; S.shake=Math.max(S.shake,k*3.5); S.lines=k*.7; cam.F=lerp(home.F,home.F*1.22,E_.io(k)); cam.y=lerp(home.y,1.15,E_.io(k)); cam.x=lerp(home.x,-.35,E_.io(k)); S.dim=k*.35;
          if(!LOW) for(let i=0;i<3;i++){ const a=rnd(0,6.28), r=rnd(.4,1.1); S.parts.push({x:S.taker.x+Math.cos(a)*r*.6,y:rnd(0,.4),z:S.taker.z+Math.sin(a)*r*.3,vx:0,vy:rnd(2,5),vz:0,r:rnd(.03,.08),c:Math.random()<.5?"#fde047":"#fb923c",life:.6,max:.6,g:-.2}); } });
        if(!LOW){ S.eyes={t:S.T,d:.85}; await run(.85,()=>{ S.shake=Math.max(S.shake,2); }); S.eyes=null; }
      }
      if(K!=="comet"||LOW){ S.vs={t:S.T,d:LOW?.7:1.25}; SND.whoosh(.6); await run(S.vs.d,()=>{}); S.vs=null; }
      const RU=LOW?.35:K==="comet"?.6:.85;
      await run(RU,(k,u,dt)=>{ const tk=S.taker; tk.pose=big&&k>.72?"wind":"run"; tk.ph+=dt*25; const e=E_.in(k)*.6+k*.4; tk.x=lerp(from.x,-.42,e); tk.z=lerp(from.z,oz-.36,e); if(big) S.hot=K==="comet"?1:k;
        if(S.bus) S.bus.x=lerp(26,0,E_.back(clamp(k*1.25))); if(!LOW&&k>.6&&K!=="comet") cam.F=lerp(home.F,home.F*1.06,(k-.6)/.4); });
      SND.kick(); S.taker.pose="kick"; burstGrass(0,oz,LOW?6:big?40:22); S.shake=Math.max(S.shake,K==="comet"?18:big?8:3); S.hot=0; S.aura=0; S.dim=0;
      if(big) S.fire=K==="comet"?"comet":"fire"; if(K==="chip"&&!LOW) S.slow=.42;
      if(K==="comet"){ SND.boom(); S.ring={x:0,y:.4,z:oz,t:S.T}; if(!LOW){ S.impact=1; await run(.13,()=>{}); S.impact=0; } S.lines=1; S.men.forEach(m=>{ m.pose="gasp"; }); }
      /* flight */
      const bar=Math.random()<.5, tgt=K==="wood"?(bar?{x:1.9*dir,y:GH-.06}:{x:(GW-.09)*dir,y:.95}):kind==="goal"?{x:F.x*dir,y:F.y}:kind==="saved"?{x:1.7*dir,y:.95}:{x:.6*dir,y:1.4};
      const dur=F?F.dur*(LOW&&K==="comet"?.45:1):kind==="saved"?.62:.42, bend=F&&F.bend?F.bend*dir:0, peak=F?F.peak:kind==="saved"?.8:1.2, zEnd=kind==="bus"?S.bus.z-.15:K==="wood"?GZ-.05:GZ+.05;
      const keepDir=kind==="saved"?dir:F?F.kdir*dir:-dir, kdelay=(F?F.kdelay:.05)*(LOW&&K==="comet"?.45:1), P1=[tgt.x/2+bend,peak,(oz+zEnd)/2], kx=S.keeper.x, cam0=Object.assign({},cam);
      const comet=e=>{ const h=Math.sin(Math.PI*e); return [tgt.x*e-dir*8.5*h*(1-e*.25)+Math.cos(e*20)*1.5*h*h, BR+(tgt.y-BR)*e+27*4*e*(1-e)*.92+Math.sin(e*20)*1.2*h*h, lerp(oz,zEnd,e)]; };
      if(K==="comet") SND.whoosh(3.2);
      await run(dur,(k,u,dt)=>{
        if(K==="comet"){ const e=clamp(k+.075*Math.sin(2*Math.PI*k)); [b.x,b.y,b.z]=comet(e); b.y=Math.max(BR,b.y); b.spin+=dt*40; pushTrail(b,LOW?18:46); embers(b,4,1.6); S.lines=Math.max(k<.25?1-k*3:0,k>.72?(k-.72)*2.6:0); S.shake=Math.max(S.shake,k>.7?(k-.7)*14:1.2);
          // the camera rides behind the ball, over the top, then drops in front of goal
          const a=E_.io(clamp(k/.22)), z=E_.io(clamp((e-.6)/.34)), F2={x:b.x*.8,y:Math.max(1.4,b.y-1.1+e*3.2),z:b.z-6.6}, lk=E_.io(clamp((e-.12)/.45)), ty=lerp(b.y+2.2,1.2,lk), tz=lerp(b.z,GZ,lk);
          F2.p=clamp(Math.atan2(F2.y-ty,Math.max(4,tz-F2.z)),-.5,.95); F2.F=1; const C=Object.assign({},CHASE,{z:6.4,p:.06,F:1});
          for(const key of ["x","y","z","p","F"]) cam[key]=lerp(lerp(cam0[key],F2[key],a),C[key],z);
          // never lose the ball: stay behind it and keep it inside the frame
          cam.z=Math.min(cam.z,b.z-5.2); const away=b.z-cam.z, wide=Math.sin(Math.PI*clamp((k-.5)/.46)); cam.F-=.36*wide; const lim=.2+.16*wide; let pb=Math.atan2(cam.y-b.y,away); cam.p=lerp(cam.p,clamp(cam.p,pb-lim,pb+lim),a); cam.x=lerp(cam.x,clamp(cam.x,b.x-away*.32,b.x+away*.32),a);
          if(!LOW) S.slow=k>.93?.3:1;
        } else {
          const e=K==="chip"?E_.io(k):k, m=1-e; b.x=2*m*e*P1[0]+e*e*tgt.x; b.y=Math.max(BR,m*m*BR+2*m*e*P1[1]+e*e*tgt.y); b.z=m*m*oz+2*m*e*P1[2]+e*e*zEnd; b.spin+=dt*(K==="chip"?6:28); pushTrail(b,K==="wall"?24:9); if(K==="wall") embers(b,3);
          const cz=E_.io(clamp(kind==="bus"?k*.35:k*.95)); for(const key in CHASE) cam[key]=lerp(home[key],CHASE[key],cz); if(kind!=="bus") cam.x=lerp(home.x,b.x*.12,cz);
          if(K==="wall"){ cam.y+=Math.sin(Math.PI*clamp(cz*1.15))*2.1; cam.p+=Math.sin(Math.PI*clamp(cz*1.15))*.06; const j=Math.sin(Math.PI*clamp((k-.12)/.5)); S.men.forEach(q=>{ if(q.wall) q.jump=Math.max(0,j)*.42; }); if(!LOW) S.slow=k>.86?.2:k>.24&&k<.42?.45:1; }
        }
        const kt=(u-kdelay)/(kind==="saved"?dur*.9:.5); if(kt>0&&kind!=="bus"){ const d=E_.out(clamp(kt)), kp=S.keeper; kp.pose="dive"; const reach=kind==="saved"?Math.abs(tgt.x)-.25:K==="chip"?2.4:big?1.9:2.1;
          kp.x=lerp(kx,keepDir*reach,d); kp.y=Math.sin(d*Math.PI)*.55+(kind==="saved"?d*.2:big?d*.35:0); kp.rot=-keepDir*d*(kind==="saved"?1.05:big?.95:1.3); }
      });
      if(K==="wood"){ // hits the frame, hangs there for a moment, then drops in
        SND.clang(); S.wood=S.T; S.shake=9; S.ring={x:b.x,y:b.y,z:GZ-.1,t:S.T}; S.flash=.3; S.flashC="#fff"; b.trail=[]; for(let i=0;i<(LOW?6:24);i++) S.parts.push({x:b.x,y:b.y,z:GZ-.1,vx:rnd(-3,3),vy:rnd(-1,3),vz:rnd(-3,0),r:.04,c:"#fff",life:.5,max:.5,g:1});
        const sx=b.x, sy=b.y; if(!LOW) S.slow=.45; S.boost=.15;
        await run(LOW?.35:.62,k=>{ if(bar){ if(k<.45){ const v=k/.45; b.y=lerp(sy,BR,v*v); b.z=lerp(GZ-.05,GZ+.12,v); } else { const v=(k-.45)/.55; b.y=BR+Math.sin(v*Math.PI*.8)*.75; b.z=lerp(GZ+.12,GZ+DEPTH-.5,v); b.x=lerp(sx,sx*.8,v); } } else { b.x=lerp(sx,-dir*1.4,k); b.z=lerp(GZ-.05,GZ+DEPTH-.4,k); b.y=Math.max(BR,lerp(sy,.35,k)+Math.sin(k*Math.PI)*.25); } b.spin+=.3; cam.z=lerp(CHASE.z,CHASE.z+1.2,E_.io(k)); });
      }
      S.slow=big&&!LOW?.3:1; S.lines=0; const camZ=cam.z, sub=o.sub?"\u200e"+o.sub:"";   // keep "+100" left to right in Arabic
      const title=K==="wood"?(bar?"IN OFF THE BAR!":"IN OFF THE POST!"):F?F.name.toUpperCase()+(o.tier>=2?"!":""):kind==="saved"?"GOLDEN HAND!":"PARKED THE BUS";
      if(kind==="goal"){
        S.net={x:b.x,y:b.y,amp:F.amp,t:S.T}; S.ring={x:b.x,y:b.y,z:GZ+.3,t:S.T}; SND.net(); SND.roar(big?1.25:.8); if(big){ if(K==="comet") SND.boom(); boom(b,LOW?14:K==="comet"?130:60); }
        S.boost=1; S.shake=Math.max(S.shake,K==="comet"?24:big?15:5); S.flash=big?.5:.2; S.flashC=K==="comet"?"#fed7aa":"#fff"; if(!big) b.trail=[];
        S.title={text:tr(title),sub,grad:F.grad,t:S.T+.05,big};
        confetti(K==="comet"?["#fde68a","#fbbf24","#ef4444","#fff7cc"]:K==="wall"?["#f0abfc","#a855f7","#fb923c","#fde047"]:["#22c55e","#f8fafc","#facc15","#3b82f6"],LOW?30:big?170:90); S.taker.z=-99; S.hero={t:S.T+(big?.42:.45),side:-Math.sign(b.x||dir),kit:TAKER}; if(navigator.vibrate&&big) try{ navigator.vibrate([40,30,80]); }catch(e){}
        const sx=b.x, sy=b.y, sz=b.z;
        await run(LOW?1.1:K==="comet"?3:2.5,(k,u,dt)=>{ if(u>.16){ S.slow=1; b.trail=[]; if(u>.7) S.fire=false; } if(!LOW) cam.z=camZ+E_.out(k)*(big?1.6:.7); const v=clamp(u/.3); b.z=lerp(sz,GZ+DEPTH-.25,E_.out(v)); b.x=sx*(1-v*.05); b.y=Math.max(BR,sy-(u>.3?(u-.3)*(u-.3)*14:0)); if(b.y<=BR&&u>.3) b.y=BR+Math.abs(Math.sin(u*9))*.15*Math.exp(-u*3);
          if(K==="comet"&&u<1.2) embers(b,3,2); S.boost=lerp(1,.35,k); const kp=S.keeper; if(kp.pose==="dive"&&u>.3){ kp.y=Math.max(-.62,kp.y-dt*2.4); kp.rot=lerp(kp.rot,-keepDir*1.45,.08); } });
        S.fire=false;
      } else if(kind==="saved"){
        b.trail=[]; b.held=true; S.keeper.pose="catch"; S.hand={x:b.x,t:S.T}; S.flash=.35; S.flashC="#ffe08a"; S.ring={x:b.x,y:b.y,z:GZ-.6,t:S.T}; SND.boom(); SND.thud(); SND.groan(); S.dim=.15; S.title={text:tr(title),sub:tr("SAVED!"),grad:["#fff6cf","#ffb300"],t:S.T+.05}; S.hero={t:S.T+(LOW?.6:1.5),side:-dir,kit:KEEPER};
        await run(LOW?1.1:3.2,(k,u)=>{ const kp=S.keeper; kp.rot=lerp(kp.rot,0,.12); kp.y=lerp(kp.y,0,.15); b.x=kp.x; b.y=1.2+kp.y; b.z=GZ-.35; if(u>.6) kp.pose="cheer"; S.taker.pose="sad"; });
      } else {
        b.trail=[]; SND.thud(); SND.groan(); S.ring={x:b.x,y:b.y,z:S.bus.z-.2,t:S.T}; S.shake=8; S.title={text:tr(title),sub,grad:["#fed7aa","#f97316"],t:S.T+.05}; S.taker.pose="sad"; S.taker.front=true;
        const sx=b.x, sy=b.y, sz=b.z;
        await run(LOW?.9:1.9,(k,u)=>{ const v=clamp(u/.9); b.z=lerp(sz,SPOT+1,E_.out(v)); b.x=lerp(sx,sx*1.8+.8,v); b.y=Math.max(BR,sy*(1-v)+Math.abs(Math.sin(v*7))*.9*(1-v)); b.spin-=.2; });
      }
    }
    function reset(){ S.ball={x:0,y:BR,z:SPOT,spin:0,held:false,trail:[]}; S.keeper={x:0,y:0,rot:0,pose:"ready"}; S.taker={x:-1.15,z:SPOT-1.5,pose:"stand",ph:0}; S.men=[]; S.oz=SPOT; S.wood=null; S.lines=0; S.impact=0; S.aura=0; S.hot=0; S.eyes=null; S.vs=null; S.hero=null; draft(); S.cut=null; S.fire=false; S.slow=1; S.bus=null; S.net=null; S.title=null; S.dim=0; S.boost=0; S.conf=[]; S.ring=null; S.hand=null; Object.assign(cam,HOME); }
    /* ---- loop ---- */
    let raf=0, last=performance.now(), skip=false;
    function frame(now){
      if(!cv.isConnected){ cancelAnimationFrame(raf); ro&&ro.disconnect(); return; }
      raf=requestAnimationFrame(frame); if(!host.offsetParent){ last=now; return; } if(LOW&&(skip=!skip)) return;
      const rdt=Math.min(.05,(now-last)/1000); last=now; const dt=rdt*(S.ff?6:S.slow); S.T+=dt; step(dt);
      if(S.slow<1&&!S.queue.length) S.slow=1; if(S.slow<1) S.letter=Math.min(1,S.letter+rdt*4); else S.letter=Math.max(0,S.letter-rdt*3);
      S.flash=Math.max(0,S.flash-rdt*1.8); S.shake*=Math.pow(.02,rdt);
      if(S.tension>.85&&!LOW&&S.T-S.beatAt>.75){ S.beatAt=S.T; SND.beat(); }
      g.setTransform(DPR,0,0,DPR,0,0); const sk=S.shake>.3?S.shake:0, pulse=S.tension>.6&&!LOW?Math.max(0,Math.sin(S.T*8.4))*S.tension*.012:0;
      g.translate((Math.random()-.5)*sk,(Math.random()-.5)*sk); if(pulse){ g.translate(W/2,H/2); g.scale(1+pulse,1+pulse); g.translate(-W/2,-H/2); }
      drawStadium(); drawPitch(); drawBoards();
      const b=S.ball, inGoal=b.z>GZ+.02;
      drawNet(); if(inGoal&&!b.held) drawBall();
      const k=S.keeper, gone=S.hero&&S.hero.kit===KEEPER&&S.T>S.hero.t; if(!gone) figure(k.x,k.y,GZ-.3,k.rot,keeperJ(k),KEEPER,false);
      if(b.held&&!gone) drawBall();
      drawGoalFrame();
      drawBus();
      // everyone in front of the goal, furthest first
      const t=S.taker, cast=S.men.map(m=>[m.z,()=>drawMan(m)]);
      cast.push([t.z,()=>{ if(S.aura) drawAura(t); figure(t.x,0,t.z,t.pose==="kick"?-.12:t.pose==="wind"?.1:0,takerJ(t),TAKER,!t.front); }]); if(!inGoal&&!b.held) cast.push([b.z,drawBall]);
      cast.sort((x,y)=>y[0]-x[0]).forEach(c=>c[1]());
      drawParts(dt); if(S.hero) drawHero(); drawConf(rdt); drawOverlay();
    }
    raf=requestAnimationFrame(frame);
    cv.addEventListener("click",()=>{ if(S.live) S.ff=true; });
    return {intro,shoot:async o=>{ S.live=true; S.ff=false; try{ await shoot(o); } finally{ S.live=S.ff=false; } },reset,setTension:v=>{ S.tension=clamp(v); },get busy(){ return S.queue.length>0; },
      destroy(){ cancelAnimationFrame(raf); ro&&ro.disconnect(); }};
  }
  /* ---- the 3D film: downloaded only when Deep Cut comes up, and only where it can run ---- */
  const FILM=(()=>{
    let mod=null, load=null, lvl=null, fails=0;
    // how much this device can draw: -1 not at all, 0 light, 1 medium, 2 full
    const level=()=>{ const T=window.__CINEMA_TEST; if(T&&T.tier!=null) return T.tier; if(lvl!=null) return lvl; lvl=-1;
      try{ const g=document.createElement("canvas").getContext("webgl2",{failIfMajorPerformanceCaveat:true}); if(!g) return lvl;
        const e=g.getExtension("WEBGL_debug_renderer_info"), n=String(g.getParameter(e?e.UNMASKED_RENDERER_WEBGL:g.RENDERER)); let m;
        if(/swiftshader|llvmpipe|software|basic render/i.test(n)) lvl=-1;
        else if(m=n.match(/adreno\D*(\d+)/i)){ const a=+m[1]; lvl=a>=725||(a>=640&&a<700)?2:a>=610?1:a>=505?0:-1; }
        else if(m=n.match(/mali-g(\d+)/i)){ const a=+m[1]; lvl=a>=700||(a>=76&&a<100)?2:a>=57?1:0; }
        else if(/apple|xclipse|immortalis|nvidia|geforce|radeon|amd/i.test(n)) lvl=2;
        else lvl=/mali|powervr|videocore/i.test(n)?0:1;
        if(g.getParameter(g.MAX_TEXTURE_SIZE)<8192||(navigator.deviceMemory||8)<=3) lvl=Math.min(lvl,0);
        const x=g.getExtension("WEBGL_lose_context"); if(x) x.loseContext(); }catch(e){}
      return lvl; };
    const able=()=>fails<2&&level()>=0, on=()=>able()&&!lowFx()&&ls.get("arc-dc-look","3d")!=="light";
    // measured while a shot plays: start one step lower for a week, or stay with the light version
    const slow=n=>{ if(n<0) ls.set("arc-dc-look","light"); else ls.set("arc-dc-level",{n,at:Date.now()}); };
    const cap=()=>{ const c=ls.get("arc-dc-level",null); return c&&Date.now()-c.at<7*864e5?c.n:2; };
    const buzz=p=>{ if(UI.vibrate) try{ navigator.vibrate&&navigator.vibrate(p); }catch(e){} };
    const ready=()=>{ if(!on()) return Promise.resolve(null); if(mod&&mod.isReady()) return Promise.resolve(mod);
      return load=load||import("./cinema/index.js").then(m=>m.prepare({tier:Math.min(level(),cap()),muted:()=>SFX.muted,tr,buzz,tooSlow:slow}).then(()=>mod=m)).catch(e=>{ fails++; console.warn("Deep Cut 3D is not available:",e); return null; }).finally(()=>{ load=null; }); };
    return {able,on,ready,level,up:()=>!!mod&&mod.isReady(),lost(){ fails++; },choose(v){ ls.set("arc-dc-look",v); if(v==="3d"){ fails=0; ls.set("arc-dc-level",null); } }};
  })();
  /* the game talks to this. While the film loads, calls wait for it; if that takes too long, this penalty is drawn instead */
  function mount(host,opt={}){
    if(!FILM.on()) return draw(host,opt);
    let im=null, three=false, gone=false, tension=0; const late=new Promise(ok=>setTimeout(()=>ok(null),opt.patience||5500));
    const use=(m,ready)=>{ if(gone) return; three=!!m; host.classList.toggle("pen3-host",three); im=m?m.attach(host,{first:opt.first,same:opt.same,lost(){ FILM.lost(); if(!gone) use(null,true); },asleep(){ if(!gone) use(null,true); }}):draw(host,{ready}); im.setTension(tension); };
    if(!FILM.up()) host.innerHTML=`<div class="pen3-load" aria-hidden="true"><i>⚽</i></div>`; host.classList.add("pen3-host");
    const ready=Promise.race([FILM.ready(),late]).then(m=>use(m,!!opt.ready));
    const light=()=>{ if(three&&lowFx()&&!gone){ im.destroy(); use(null,false); } };      // eco mode came on during the game
    return {
      // o.by is when the question must be up: a late start gets a shorter opening, or none
      async intro(o={}){ await ready; if(gone) return; light(); const left=o.by?o.by-now():1e9; if(left<(three?1000:2300)) return im.reset(); await im.intro(Object.assign({fast:left<(opt.first?3300:2300)},o)); },
      async shoot(o){ await ready; if(gone) return; light(); let stuck=0; await Promise.race([im.shoot(o),new Promise(ok=>{ stuck=setTimeout(ok,45000); })]); clearTimeout(stuck); },      // whatever happens, the game goes on
      reset(){ if(im&&!gone) im.reset(); },
      setTension(v){ tension=v; if(im&&!gone) im.setTension(v); },
      get busy(){ return !!im&&im.busy; },
      destroy(){ if(gone) return; gone=true; if(im) im.destroy(); }
    };
  }
  /* "3D" or "Light", kept on this device; hidden where only the light one can run */
  const lookHTML=()=>FILM.able()?`<div class="field pen-look"><span>Penalty scenes</span><div class="seg" data-look>${[["3d","🎬 3D film"],["light","⚡ Light"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${(ls.get("arc-dc-look","3d")==="light"?"light":"3d")===v}">${l}</button>`).join("")}</div><p class="note pen-looknote"></p></div>`:"";
  const lookBind=root=>{ const w=root.querySelector("[data-look]"); if(!w) return; const note=()=>{ const light=ls.get("arc-dc-look","3d")==="light"; w.nextElementSibling.textContent=lowFx()?"Eco mode or reduced motion is on, so the light version is used for now.":light?"A drawn version that is easier on the battery.":"The full stadium in 3D. If the phone gets warm, choose Light."; };
    w.querySelectorAll("button").forEach(b=>b.onclick=()=>{ FILM.choose(b.dataset.v); w.querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed",String(x===b))); note(); warm(); }); note(); };
  /* get the film ready while people are still choosing their settings */
  const warm=()=>{ if(FILM.on()) setTimeout(()=>FILM.ready(),350); };
  return {mount,warm,lookHTML,lookBind,FIN,FILM};
})();

/* ================= Deep Cut =================
   7 prompts, 25 seconds each: name one player who fits. Every player who fits is ranked by fame,
   and the further down that list your answer is, the more it scores. */
const DC=(()=>{
  const TIERS=[["Easy goal","⚪",10],["Woodwork","🟢",25],["Panenka","🔵",45],["Screamer","🔥",70],["Comet shot","☄️",100]];
  const CUTS=[.12,.35,.6,.85];
  const GROUP={Goalkeeper:["GK"],Defender:["CB","FB"],Midfielder:["DM","CM","AM"],Forward:["W","ST"]};
  const LOWER={Goalkeeper:"goalkeeper",Defender:"defender",Midfielder:"midfielder",Forward:"forward"};
  function rng(seed){ let h=1779033703^String(seed).length; for(const ch of String(seed)){ h=Math.imul(h^ch.charCodeAt(0),3432918353); h=h<<13|h>>>19; }
    let a=h>>>0; return ()=>{ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
  const stintsOf=id=>{ const f=RAWD.players[id][5], out=[]; for(let i=0;i<f.length;i+=3) out.push([f[i],f[i+1],f[i+2]]); return out; };
  const inDecade=(id,c,d)=>stintsOf(id).some(([cl,a,b])=>cl===c&&a&&b&&a<=d+9&&b>=d);
  const nm=k=>COUNTRIES[k].flag+" "+COUNTRIES[k].name;
  // a prompt is a small array so every device in a room can rebuild it
  function make(s){
    const [t,a,b]=s; let title, pred, sub="";
    if(t==="c"){ title=`Played for ${CLUBS[a].name}`; pred=p=>p.clubs.has(a); }
    else if(t==="cc"){ title=`Played for ${CLUBS[a].name} and ${CLUBS[b].name}`; pred=p=>p.clubs.has(a)&&p.clubs.has(b); }
    else if(t==="nl"){ title=`${nm(a)} · played in ${leagueName(b)}`; pred=p=>p.k===a&&p.leagues.has(b); }
    else if(t==="nc"){ title=`${nm(a)} · played for ${CLUBS[b].name}`; pred=p=>p.k===a&&p.clubs.has(b); }
    else if(t==="co"){ title=`Played under ${COACHES[a]}`; pred=p=>p.coaches.has(a); }
    else if(t==="pc"){ title=`A ${LOWER[a]} who played for ${CLUBS[b].name}`; pred=p=>GROUP[a].includes(p.pos)&&p.clubs.has(b); }
    else if(t==="uc"){ title=`Won the Champions League · played for ${CLUBS[a].name}`; pred=p=>p.ucl>0&&p.clubs.has(a); }
    else if(t==="dc"){ title=`Played for ${CLUBS[a].name} in the ${b}s`; pred=p=>inDecade(p.id,a,b); }
    else if(t==="np"){ title=`${nm(a)} · a ${LOWER[b]}`; pred=p=>p.k===a&&GROUP[b].includes(p.pos); }
    else if(t==="xi"){ const x=(EX.xi||[])[a]||[]; const set=new Set((x[7]||[]).map(r=>r[0]).filter(i=>i>=0));
      title=`Started for ${x[1]}: ${x[0]}`; sub=`${x[2]} · ${x[3]} · ${String(x[4]).slice(0,4)}`; pred=p=>set.has(p.id); }
    const ids=PLAYERS.filter(pred).map(p=>p.id);       // PLAYERS is in fame order, so ids are too
    return {spec:s,title,sub,pred,ids,known:ids.filter(i=>PLAYERS[i].tier<=1).length};
  }
  const cache=new Map(); const get=s=>{ const k=s.join(","); if(!cache.has(k)) cache.set(k,make(s)); return cache.get(k); };
  function prompts(n,level,seed){
    const R=rng(seed), one=a=>a[Math.floor(R()*a.length)], niche=level==="niche";
    const byFame=CLUBS.map((c,i)=>i).sort((x,y)=>clubFame[y]-clubFame[x]);
    const clubs=niche?byFame.slice(12,90):BIG_CLUBS.slice(0,30), clubs2=niche?byFame.slice(0,90):BIG_CLUBS;
    const decs=niche?[1970,1980,1990,2000,2010]:[1990,2000,2010,2020];
    const types=niche?["cc","nc","co","dc","xi","xi","pc","nl","np","dc"]:["c","cc","nl","nc","co","pc","dc","uc","np","cc"];
    const order=types.map(t=>[R(),t]).sort((x,y)=>x[0]-y[0]).map(x=>x[1]);
    const out=[], seen=new Set(); let i=0, guard=0;
    while(out.length<n&&guard++<4000){
      const t=order[i%order.length]; let s;
      if(t==="c") s=["c",one(clubs)];
      else if(t==="cc"){ const a=one(clubs2), b=one(clubs2); if(a===b) continue; s=["cc",Math.min(a,b),Math.max(a,b)]; }
      else if(t==="nl"){ const k=one(BIG_NATS), l=one(BIG_LEAGUES); if(k===l) continue; s=["nl",k,l]; }
      else if(t==="nc") s=["nc",one(BIG_NATS),one(clubs2)];
      else if(t==="co") s=["co",one(BIG_COACHES)];
      else if(t==="pc") s=["pc",one(["Goalkeeper","Defender","Midfielder","Forward"]),one(clubs)];
      else if(t==="uc") s=["uc",one(BIG_CLUBS.slice(0,20))];
      else if(t==="dc") s=["dc",one(clubs),one(decs)];
      else if(t==="np") s=["np",one(BIG_NATS),one(["Goalkeeper","Defender","Midfielder","Forward"])];
      else if(t==="xi"){ const L=(EX.xi||[]).length; if(!L) { i++; continue; } s=["xi",Math.floor(R()*L)]; }
      const key=s.join(","); if(seen.has(key)) continue;
      const P=get(s), ok=t==="xi"?P.ids.length>=9:(niche?P.known>=5&&P.ids.length<=500:P.known>=10&&P.ids.length<=900);
      if(!ok) continue;
      seen.add(key); out.push(s); i++;
    }
    return out;
  }
  function rate(s,id){
    const P=get(s), r=P.ids.indexOf(id); if(r<0) return null;
    const n=P.ids.length, pct=n>1?r/(n-1):0; let t=0; while(t<CUTS.length&&pct>=CUTS[t]) t++;
    return {rank:r+1,n,tier:t,pts:TIERS[t][2]};
  }
  // full name match for a rare answer; a lone surname is read as the most famous player who fits
  function answer(s,text){ const P=get(s); const r=resolve(text,P.pred); if(!r) return {err:"unknown"}; if(!r.ok) return {err:"nofit",p:r.p}; return {p:r.p,rate:rate(s,r.p.id)}; }
  /* two different wrong names and the shot is saved; sending the same one again is not counted twice. m: the names missed so far */
  const TRIES=2, key=(r,v)=>r.p?"p"+r.p.id:v.trim().toLowerCase().replace(/\s+/g," ");
  function wrong(r,v,m){ const k=key(r,v); if(!m.includes(k)) m.push(k); const left=TRIES-m.length, why=r.err==="unknown"?`No player called “${v.trim()}” in the database.`:`${r.p.base} doesn't fit this one.`;
    return {out:left<=0,html:`<span>${E(why)}</span> <b>${left===1?"One more wrong name and it's saved.":""}</b>`}; }
  const badge=t=>t==null?`<span class="dc-tier miss">❌ No goal</span>`:`<span class="dc-tier t${t}">${TIERS[t][1]} ${TIERS[t][0]}</span>`;
  function reveal(s,mine){
    const P=get(s), ob=P.ids.slice(0,3), known=P.ids.filter(i=>PLAYERS[i].tier<=1&&!ob.includes(i)), gems=known.slice(-3).reverse();
    const chip=i=>`<span class="combo-pl${i===mine?" me":""}"><i>${COUNTRIES[PLAYERS[i].k].flag}</i>${E(PLAYERS[i].base)}</span>`;
    return `<div class="dc-reveal"><div class="section-label"><span>Most obvious</span><span>${P.ids.length} players fit</span></div><div class="combo-ans">${ob.map(chip).join("")}</div>
      ${gems.length?`<div class="section-label"><span>Deep cuts you could have said</span></div><div class="combo-ans">${gems.map(chip).join("")}</div>`:""}</div>`;
  }
  const card=(s,i,n)=>{ const P=get(s); return `<div class="dc-card"><span class="dc-n">Prompt ${i+1} of ${n}</span><b class="dc-q">${E(P.title)}</b>${P.sub?`<small>${E(P.sub)}</small>`:""}</div>`; };
  return {TIERS,prompts,get,rate,answer,wrong,badge,reveal,card,rng};
})();

const DCSolo={
  day(){ return new Date(Date.now()-2*3600e3).toISOString().slice(0,10); },   // the daily changes at 02:00 UTC
  open(){
    const main=q("ol-main"); S.view="deepcut"; clearInterval(this.iv); if(this.scene){ this.scene.destroy(); this.scene=null; }
    const cfg=Object.assign({mode:"daily",level:"classic"},ls.get("arc-dc",{})), day=this.day();
    const done=lv=>ls.get(`arc-dc-d-${day}-${lv}`,null), streak=ls.get("arc-dc-streak",{n:0,last:""});
    main.innerHTML=`<h2 class="view-title">Deep Cut</h2>
      <p class="lede">Seven prompts, 25 seconds each. Name any player who fits. Everyone who fits is ranked by fame, and every answer is a shot on goal: the deeper your pick, the better the finish, from an easy penalty to a Comet shot. Two wrong names and the keeper saves it. One ⚡ Double per game.</p>
      <div class="dc-ladder">${DC.TIERS.map(([n,e,p],i)=>`<span class="dc-tier t${i}">${e} ${n} <b>${p}</b></span>`).join("")}</div>
      <div class="panel"><div class="field"><span>Mode</span><div class="seg" id="dcs-m">${[["daily","📅 Today's Daily"],["free","♾️ Unlimited"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${v===cfg.mode}">${l}</button>`).join("")}</div></div>
        <div class="field"><span>Prompts</span><div class="seg" id="dcs-v">${[["classic","Classic"],["niche","Niche"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${v===cfg.level}">${l}</button>`).join("")}</div></div>
        ${PEN.lookHTML()}
        <p class="note" id="dcs-info" style="margin:0"></p>
        <button class="btn primary go" id="dcs-go">Kick off</button></div>
      <p class="note">Classic uses big clubs and stars. Niche goes deeper: smaller clubs, old decades and famous line-ups. Playing with friends? Choose <b>Deep Cut</b> in an online room: naming someone nobody else said earns a bonus.</p>`;
    const info=()=>{ const d=done(cfg.level); q("dcs-info").textContent=cfg.mode==="daily"?(d?`Today's ${cfg.level==="niche"?"Niche":"Classic"} Daily: ${d.score} points. Come back tomorrow, or see your card.`:`Same 7 prompts for everyone today. Streak: ${streak.last&&(streak.last===day||streak.last===this.prev(day))?streak.n:0} 🔥`):`Best: ${ls.get("arc-dc-best-"+cfg.level,0)} points`;
      q("dcs-go").textContent=cfg.mode==="daily"&&d?"See today's card":"Kick off"; };
    const seg=(id,k)=>q(id).querySelectorAll("button").forEach(b=>b.onclick=()=>{ q(id).querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed","false")); b.setAttribute("aria-pressed","true"); cfg[k]=b.dataset.v; info(); });
    seg("dcs-m","mode"); seg("dcs-v","level"); info(); PEN.lookBind(main); PEN.warm();
    q("dcs-go").onclick=()=>{ ls.set("arc-dc",cfg); const d=cfg.mode==="daily"&&done(cfg.level); if(d){ this.st={cfg,day,rows:d.rows,specs:d.specs,score:d.score,i:d.rows.length}; return this.summary(); } this.start(cfg); };
  },
  prev(day){ const d=new Date(day+"T12:00:00Z"); d.setUTCDate(d.getUTCDate()-1); return d.toISOString().slice(0,10); },
  start(cfg){
    const day=this.day(), seed=cfg.mode==="daily"?`dc-${day}-${cfg.level}`:Math.random();
    this.st={cfg,day,specs:DC.prompts(7,cfg.level,seed),i:0,rows:[],score:0,joker:true,armed:false,locked:true};
    if(this.scene) this.scene.destroy();
    q("ol-main").innerHTML=`<div class="dc-play"><div class="dc-hud"><span>${cfg.mode==="daily"?`📅 Daily · ${cfg.level==="niche"?"Niche":"Classic"}`:"♾️ Unlimited"}</span><span>Score <b id="dcs-score">0</b></span></div>
      <div class="pen-wrap"><div id="dcs-scene"></div><div class="pen-clock" id="dcs-ck" hidden></div></div>
      <div id="dcs-q" class="dc-qwrap"></div>
      <form class="answer" id="dcs-form" hidden><input id="dcs-in" autocomplete="off" spellcheck="false" placeholder="Name a player who fits…" aria-label="Player name"><button class="btn primary">Shoot</button></form>
      <div class="feedback" id="dcs-fb" aria-live="polite"></div>
      <div class="actions" id="dcs-act" hidden><button class="btn" id="dcs-x2"></button><button class="btn ghost" id="dcs-skip">Skip</button></div><div id="dcs-out"></div></div>`;
    this.scene=PEN.mount(q("dcs-scene"),{first:true});
    const x2=q("dcs-x2"), st=this.st;
    x2.onclick=()=>{ if(!st.joker||st.locked) return; st.armed=!st.armed; this.paintX2(); };
    q("dcs-form").onsubmit=e=>{ e.preventDefault(); const v=q("dcs-in").value; if(v.trim()) this.shoot(v); };
    q("dcs-skip").onclick=()=>this.done(null,"bus");
    clearInterval(this.iv); this.iv=setInterval(()=>{ if(S.view!=="deepcut"||this.st!==st){ clearInterval(this.iv); return; }
      if(!st.locked){ const left=st.end-now(); this.scene.setTension(left<10000?1-left/10000:0); if(left<=0) this.done(null,"saved"); } },200);
    this.ask();
  },
  paintX2(){ const st=this.st, b=q("dcs-x2"); if(!b) return; b.textContent=st.armed?"⚡ Double armed":st.joker?"⚡ Double this one":"⚡ Double used"; b.disabled=!st.joker||st.locked; b.classList.toggle("primary",st.armed); },
  async ask(){
    // the camera flies in first, then the question lands, then the clock starts
    const st=this.st, s=st.specs[st.i], n=st.i+1, sc=this.scene; st.locked=true;
    q("dcs-q").innerHTML=""; q("dcs-out").innerHTML=""; q("dcs-fb").textContent=""; q("dcs-fb").className="feedback";
    q("dcs-form").hidden=true; q("dcs-act").hidden=true; q("dcs-ck").hidden=true;
    if(st.i>0) sc.reset();
    const last=n===st.specs.length; await sc.intro({text:`${n} / ${st.specs.length}`,sub:last?"LAST PENALTY":"PENALTY",last});
    if(this.st!==st||S.view!=="deepcut"||this.scene!==sc||!q("dcs-q")) return;
    q("dcs-q").innerHTML=DC.card(s,st.i,st.specs.length); q("dcs-q").firstElementChild.classList.add("land"); SFX.play("go");
    q("dcs-form").hidden=false; q("dcs-act").hidden=false; q("dcs-in").disabled=false; q("dcs-in").value="";
    st.locked=false; st.miss=[]; st.end=now()+25000; this.paintX2(); q("dcs-skip").disabled=false;
    q("dcs-ck").hidden=false; q("dcs-ck").innerHTML=clockHTML("dcs-clock",st.end,25,true);
    try{ q("dcs-in").focus({preventScroll:true}); }catch(e){}
  },
  shoot(v){
    const st=this.st, fb=q("dcs-fb"); if(st.locked) return; const r=DC.answer(st.specs[st.i],v);
    if(r.err){ const w=DC.wrong(r,v,st.miss); SFX.play("bad"); if(w.out) return this.done(null,"missed"); fb.className="feedback err"; fb.innerHTML=w.html; q("dcs-in").value=""; return; }
    this.done(r);
  },
  async done(r,how){
    const st=this.st; if(st.locked) return; st.locked=true;
    const x=r&&st.armed?2:1, pts=r?r.rate.pts*x:0; if(r&&st.armed) st.joker=false; st.armed=false;
    st.score+=pts; st.rows.push(r?[r.p.id,r.rate.tier,pts,x]:[-1,null,0,1]); const sc=this.scene, i=st.i;
    q("dcs-in").disabled=true; q("dcs-in").blur(); q("dcs-act").hidden=true; q("dcs-form").hidden=true; q("dcs-ck").hidden=true; q("dcs-ck").innerHTML="";
    const fb=q("dcs-fb"); fb.className="feedback"; fb.innerHTML=r?`<b>${E(r.p.base)}</b> steps up…`:"";
    const top=q("dcs-scene").getBoundingClientRect().top; if(top<0||top>innerHeight*.5) q("dcs-scene").scrollIntoView({behavior:"smooth",block:"start"});
    const film={question:DC.get(st.specs[i]).title,caption:r?`${r.p.base} steps up…`:""};
    await sc.shoot(Object.assign(film,r?{tier:r.rate.tier,sub:`+${pts}${x>1?"  ⚡×2":""}`}:{kind:how==="bus"?"bus":"saved"}));
    if(this.st!==st||st.i!==i||!q("dcs-out")) return;
    q("dcs-score").textContent=st.score;
    if(r){ fb.className="feedback ok"; fb.innerHTML=`${DC.badge(r.rate.tier)} <b>${E(r.p.base)}</b> · #${r.rate.rank} of ${r.rate.n} by fame · +${pts}${x>1?" (⚡×2)":""}`; SFX.play("ok"); }
    else { fb.className="feedback err"; fb.innerHTML=how==="bus"?`🚌 You parked the bus: no goal this time.`:how==="missed"?`🧤 Two wrong names, the keeper saved it.`:`🧤 Time's up, the keeper saved it.`; }
    const last=st.i+1>=st.specs.length;
    q("dcs-out").innerHTML=DC.reveal(st.specs[st.i],r&&r.p.id)+`<div class="actions"><button class="btn primary" id="dcs-next">${last?"Full time":"Next penalty"}</button></div>`;
    q("dcs-next").onclick=()=>{ if(last) return this.finish(); st.i++; q("dcs-scene").scrollIntoView({behavior:"smooth",block:"start"}); this.ask(); };
    try{ q("dcs-next").focus({preventScroll:true}); }catch(e){}
  },
  finish(){
    const st=this.st; if(this.scene){ this.scene.destroy(); this.scene=null; }
    if(st.cfg.mode==="daily"){ const k=`arc-dc-d-${st.day}-${st.cfg.level}`; if(!ls.get(k,null)){ ls.set(k,{score:st.score,rows:st.rows,specs:st.specs});
        const s=ls.get("arc-dc-streak",{n:0,last:""}); if(s.last!==st.day){ ls.set("arc-dc-streak",{n:s.last===this.prev(st.day)?s.n+1:1,last:st.day}); } } }
    else { const k="arc-dc-best-"+st.cfg.level; if(st.score>ls.get(k,0)){ ls.set(k,st.score); st.best=true; } }
    track("names",{n:st.rows.filter(r=>r[0]>=0).length});
    this.summary();
  },
  share(){ const st=this.st; return `Deep Cut${st.cfg.mode==="daily"?" · Daily "+st.day:""} (${st.cfg.level==="niche"?"Niche":"Classic"})\n${st.rows.map(r=>r[1]==null?"❌":DC.TIERS[r[1]][1]).join("")} · ${st.score} pts\n${location.origin+location.pathname}#deepcut`; },
  summary(){
    const st=this.st, streak=ls.get("arc-dc-streak",{n:0});
    q("ol-main").innerHTML=`<h2 class="view-title">Full time</h2>
      <div class="dc-total"><b>${st.score}</b><span>points${st.cfg.mode==="daily"?` · 📅 Daily ${E(st.day)} · 🔥 ${streak.n}`:st.best?" · new best!":""}</span></div>
      <div class="dc-strip">${st.rows.map(r=>`<span>${r[1]==null?"❌":DC.TIERS[r[1]][1]}</span>`).join("")}</div>
      <div class="dc-sum">${st.rows.map((r,i)=>{ const P=DC.get(st.specs[i]); return `<div class="dc-row"><span class="dc-q">${E(P.title)}</span><span>${r[0]>=0?`<b>${E(PLAYERS[r[0]].base)}</b> ${DC.badge(r[1])}`:DC.badge(null)}</span><b class="pts">+${r[2]}${r[3]>1?" ⚡":""}</b></div>`; }).join("")}</div>
      <div class="actions"><button class="btn primary" id="dcs-share">Share</button><button class="btn" id="dcs-again">${st.cfg.mode==="daily"?"Play Unlimited":"Play again"}</button><button class="btn ghost" id="dcs-menu">Settings</button></div>`;
    if(st.score>=400&&window.FX) confetti();
    q("dcs-share").onclick=async()=>{ const t=this.share(); try{ if(navigator.share) await navigator.share({text:t}); else { await navigator.clipboard.writeText(t); toast("Copied. Paste it anywhere."); } }catch(e){} };
    q("dcs-again").onclick=()=>this.start(Object.assign({},st.cfg,{mode:"free"}));
    q("dcs-menu").onclick=()=>this.open();
  }
};

ENG.deepcut={
  async start(set){ const t=now()+4000, level=set.level||"classic", total=+set.rounds||7, secs=+set.secs||25;
    return {kind:"deepcut",at:now(),round:0,total,level,secs,specs:DC.prompts(total,level,Math.random()),startsAt:t,endsAt:t+secs*1000,phase:"play",players:onlineUids(),scores:{}}; },
  async hostTick(){ const g=S.game;
    if(g.phase==="play"){ const ans=S.answers[g.round]||{}; const all=arr(g.players).every(u=>ans[u]); if(now()>g.endsAt+1000||(all&&now()>g.startsAt)) await this.score(); }
    else if(g.phase==="results"&&now()>g.nextAt) await this.next(); },
  async score(){ const g=clone(S.game); if(g.phase!=="play") return; const ans=S.answers[g.round]||{}, s=arr(g.specs[g.round]); g.scores=g.scores||{};
    const cnt={}; Object.values(ans).forEach(a=>{ if(a&&a.id!=null) cnt[a.id]=(cnt[a.id]||0)+1; });
    const res={}, many=arr(g.players).length>1;
    arr(g.players).forEach(u=>{ const a=ans[u]; const r=a&&a.id!=null?DC.rate(s,+a.id):null;
      const uniq=!!(r&&many&&cnt[a.id]===1), pts=r?(r.pts+(uniq?20:0))*(a.x?2:1):0;
      res[u]={id:r?+a.id:null,t:r?r.tier:null,p:pts,u:uniq?1:0,x:a&&a.x?1:0}; if(pts) g.scores[u]=(g.scores[u]||0)+pts; });
    g.res=g.res||{}; g.res["r"+g.round]=res; g.phase="results";
    const show=Math.max(...Object.values(res).map(r=>r.t==null?10.5:[7,9.5,10,11.8,22][r.t]),8); g.nextAt=now()+Math.round(show+12)*1000; await setGame(g);      // the longest shot anyone is watching, then time to read
    const best=Object.keys(res).filter(u=>res[u].t!=null).sort((a,b)=>res[b].t-res[a].t)[0];
    if(best&&res[best].t>=3) sys(`${DC.TIERS[res[best].t][1]} ${DC.TIERS[res[best].t][0]} from ${pname(best)}: ${PLAYERS[res[best].id].base}`); },
  async next(){ const g=clone(S.game); if(g.phase!=="results") return;
    if(g.round+1>=g.total){ g.phase="over"; g.scores=g.scores||{}; await setGame(g); const sc=g.scores, best=Math.max(0,...Object.values(sc)), win=Object.keys(sc).filter(u=>sc[u]===best&&best>0);
      if(win.length){ await award(win,3,true); sys(`🏆 ${win.map(pname).join(" & ")} won Deep Cut with ${best} points`); } return; }
    g.round++; g.phase="play"; g.startsAt=now()+4000; g.endsAt=g.startsAt+g.secs*1000; delete g.nextAt; await setGame(g); },
  jokerLeft(g){ for(let r=0;r<g.round;r++){ const a=(S.answers[r]||{})[S.uid]; if(a&&a.x) return false; } const res=g.res||{}; return !Object.keys(res).some(k=>res[k][S.uid]&&res[k][S.uid].x); },
  render(st){
    const g=S.game, r=g.round, inGame=arr(g.players).includes(S.uid), s=arr(g.specs[r]);
    if(g.phase==="over"){
      if(skel(st,`dc-over-${g.at}`,`<h3 class="view-title" style="font-size:34px">Full time</h3><div id="dco-stand"></div><div id="dco-end"></div><div id="dco-recap"></div>`)){
        const sc=g.scores||{}, ord=arr(g.players).slice().sort((a,b)=>(sc[b]||0)-(sc[a]||0)), res=g.res||{};
        q("dco-stand").innerHTML=`<div class="standings">${ord.map(u=>`<div><span>${E(pav(u))} ${E(pname(u))} <span class="dc-strip sm">${Array.from({length:g.total},(_,i)=>{ const x=(res["r"+i]||{})[u]; return x&&x.t!=null?DC.TIERS[x.t][1]:"❌"; }).join("")}</span></span><b>${sc[u]||0} pts</b></div>`).join("")}</div>`;
        q("dco-recap").innerHTML=`<div class="dc-sum">${Array.from({length:g.total},(_,i)=>{ const x=(res["r"+i]||{})[S.uid]; return `<div class="dc-row"><span class="dc-q">${E(DC.get(arr(g.specs[i])).title)}</span><span>${x&&x.id!=null?`<b>${E(PLAYERS[x.id].base)}</b> ${DC.badge(x.t)}`:DC.badge(null)}</span><b class="pts">+${x?x.p:0}</b></div>`; }).join("")}</div>`;
        q("dco-end").innerHTML=endButtons(); bindEnd(st);
        if(ord[0]===S.uid&&(sc[S.uid]||0)>0){ SFX.play("win"); confetti(); }
      } return; }
    if(g.phase==="results"){
      if(skel(st,`dc-res-${g.at}-${r}`,`<div class="pen-wrap"><div id="dco-scene"></div></div>${DC.card(s,r,g.total)}<div class="ol-board" id="dco-res"></div><div id="dco-rev"></div>
          <div class="actions">${S.host?`<button class="btn primary" id="dco-next">${r+1>=g.total?"Final whistle":"Next prompt"}</button>`:""}<span class="note" id="dco-auto"></span></div>`)){
        const res=(g.res||{})["r"+r]||{};
        q("dco-res").innerHTML=Object.keys(res).sort((a,b)=>res[b].p-res[a].p).map(u=>{ const x=res[u];
          return `<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}${x.id!=null?` · <b>${E(PLAYERS[x.id].base)}</b>`:""}</span><span class="st">${DC.badge(x.t)}${x.u?" ✨ only one":""}${x.x?" ⚡":""}</span><b class="pts">+${x.p}</b></div>`; }).join("");
        q("dco-rev").innerHTML=DC.reveal(s,res[S.uid]&&res[S.uid].id);
        const me0=res[S.uid]; if(me0&&q("dco-scene")){ const sc=this.scene=PEN.mount(q("dco-scene"),{ready:true,same:true,patience:2500}), film={question:DC.get(s).title,caption:me0.id!=null?`${PLAYERS[me0.id].base} steps up…`:""}; const sub=me0.t!=null?`+${me0.p}${me0.x?"  ⚡×2":""}${me0.u?"  ✨":""}`:""; const spoil=["dco-res","dco-rev"].map(q); spoil.forEach(e=>e.style.visibility="hidden");   // no scores before the ball lands
          sc.shoot(Object.assign(film,me0.t!=null?{tier:me0.t,sub}:{kind:"saved"})).then(()=>spoil.forEach(e=>{ e.style.visibility=""; e.classList.add("dc-in"); })); }
        if(q("dco-next")) q("dco-next").onclick=()=>Host.run(()=>this.next());
      } return; }
    const mine=(S.answers[r]||{})[S.uid];
    if(skel(st,`dc-play-${g.at}-${r}`,`<div class="pen-wrap"><div id="dco-scene"></div><div class="pen-clock" id="dco-ck">${clockHTML("dco-clock",g.endsAt,g.secs,true)}</div></div>
        <div id="dco-q" class="dc-qwrap"${now()<g.startsAt?" hidden":""}>${DC.card(s,r,g.total)}</div><div class="ol-count" id="dco-count"></div>
        ${inGame?`<form class="answer" id="dco-form"><input id="dco-in" autocomplete="off" spellcheck="false" placeholder="Name a player who fits…" aria-label="Player name"><button class="btn primary">Shoot</button></form>
          <div class="actions"><button class="btn" id="dco-x2"></button></div>`:`<div class="ol-note">You'll play from the next game.</div>`}
        <div class="feedback" id="dco-fb" aria-live="polite"></div>
        <div class="section-label"><span>Answers</span><span>rarer = more points · only one to say it +20</span></div><div class="ol-board" id="dco-live"></div>`)){
      this.armed=false; const wait=g.startsAt-now(), last=r+1===g.total, sc=this.scene=PEN.mount(q("dco-scene"),{ready:wait<2800,first:!r,patience:Math.max(1500,wait+4000)});
      if(wait>=2800) sc.intro({text:`${r+1} / ${g.total}`,sub:last?"LAST PENALTY":"PENALTY",last,by:g.startsAt});
      if(q("dco-form")){ q("dco-form").onsubmit=e=>{ e.preventDefault(); const v=q("dco-in").value; if(v.trim()) this.answer(v); };
        q("dco-x2").onclick=()=>{ if(!this.jokerLeft(S.game)) return; this.armed=!this.armed; this.paintX2(); }; }
      this.clientTick();
    }
    this.paintX2();
    if(q("dco-in")&&mine){ const p=PLAYERS[mine.id]; q("dco-in").disabled=true; q("dco-in").value=""; q("dco-in").placeholder=p?`Locked in: ${p.base}`:"No tries left"; }
    const ans=S.answers[r]||{};
    q("dco-live").innerHTML=arr(g.players).map(u=>`<div class="ol-brow${u===S.uid?" me":""}"><span class="ol-av">${E(pav(u))}</span><span class="nm">${E(pname(u))}</span><span class="st">${ans[u]?"🔒 locked in":"thinking…"}</span><b class="pts">${(g.scores||{})[u]||0}</b></div>`).join("");
  },
  paintX2(){ const b=q("dco-x2"); if(!b) return; const g=S.game, left=this.jokerLeft(g), locked=!!(S.answers[g.round]||{})[S.uid];
    b.textContent=this.armed?"⚡ Double armed":left?"⚡ Double this one":"⚡ Double used"; b.disabled=!left||locked; b.classList.toggle("primary",!!this.armed); },
  answer(v){
    const g=S.game, fb=q("dco-fb"); if(g.phase!=="play"||now()<g.startsAt||now()>g.endsAt) return;
    if((S.answers[g.round]||{})[S.uid]) return;
    const r=DC.answer(arr(g.specs[g.round]),v);
    if(r.err){ const k=`${g.at}-${g.round}`; let m=this.miss; if(!m||m.k!==k){ try{ m=JSON.parse(sessionStorage.getItem("arc-dc-miss")); }catch(e){} if(!m||m.k!==k) m={k,l:[]}; }   // kept over a reload
      const w=DC.wrong(r,v,m.l); this.miss=m; try{ sessionStorage.setItem("arc-dc-miss",JSON.stringify(m)); }catch(e){} SFX.play("bad"); q("dco-in").value=""; fb.className="feedback err"; fb.innerHTML=w.html;
      if(w.out){ this.armed=false; fb.textContent="🧤 Two wrong names, the keeper saves this one."; S.net.set(R(`answers/${g.round}/${S.uid}`),{m:1}); } return; }
    const x=this.armed&&this.jokerLeft(g); this.armed=false;
    S.net.set(R(`answers/${g.round}/${S.uid}`),x?{id:r.p.id,x:1}:{id:r.p.id}); track("names"); SFX.play("ok");
    fb.className="feedback ok"; fb.innerHTML=`🔒 <b>${E(r.p.base)}</b> locked in${x?" with ⚡ Double":""}. Its rarity shows when the prompt ends.`;
  },
  clientTick(){
    const g=S.game; if(!g||g.kind!=="deepcut") return;
    if(g.phase==="results"){ const a=q("dco-auto"); if(a) a.textContent=`Next prompt in ${Math.max(0,Math.ceil((g.nextAt-now())/1000))}s`; return; }
    if(g.phase!=="play") return; const inp=q("dco-in"), cnt=q("dco-count"); if(!cnt) return; const t=now();
    if(t<g.startsAt){ const s=Math.ceil((g.startsAt-t)/1000); if(cnt.textContent!==String(s)){ cnt.textContent=String(s); SFX.play("tick"); } if(inp) inp.disabled=true; }
    else if(t<=g.endsAt){ const qw=q("dco-q"); if(qw&&qw.hidden){ qw.hidden=false; qw.firstElementChild.classList.add("land"); }
      if(cnt.textContent){ cnt.textContent=""; SFX.play("go"); } if(inp&&inp.disabled&&!(S.answers[g.round]||{})[S.uid]){ inp.disabled=false; try{ inp.focus({preventScroll:true}); }catch(e){} }
      if(this.scene){ const left=g.endsAt-t; this.scene.setTension(!(S.answers[g.round]||{})[S.uid]&&left<10000?1-left/10000:0); } }
  }
};

window.ARC_DEBUG={XI,XISolo,DEG,DegSolo,DC,DCSolo,PEN};  // for tests
/* ================= Entry points ================= */
async function open(h){
  shell();
  const main=q("ol-main");
  if(!S.net){ main.innerHTML=`<p class="note">Connecting…</p>`; S.net=await getNet(); }
  modeBadge();
  if(h==="duel") return Duel.open();
  if(h==="whoami") return WhoSolo.open("whoami");
  if(h==="career") return WhoSolo.open("career");
  if(h==="worldcup") return WCSolo.open();
  if(h==="xi") return XISolo.open();
  if(h==="degrees") return DegSolo.open();
  if(h==="deepcut") return DCSolo.open();
  if(h==="challenges") return renderChallenges();
  if(S.view==="home"&&h!=="online") stopPub();
  if(!S.net.auth.signedIn()||!S.profile.name){ stopPub(); return renderSignIn(); }
  S.uid=S.net.uid();
  const m=h.match(/^join-([A-Z]{5})$/);
  if(m) return enterRoom(m[1]);
  socialStart();
  if(h==="leaders") return renderLeaders();
  if(h==="friends") return renderFriends();
  if(h==="profile") return renderProfile(S.uid);
  const um=h.match(/^u-([A-Za-z0-9_-]+)$/); if(um) return renderProfile(um[1]);
  if(S.code&&S.view!=="room"){ /* came back to the online home while still in a room */ }
  renderHome();
}
window.ONLINE={open};
applyUI(); headerButtons(); paintRejoin();
if(ls.get("arc-online",false)&&S.profile.name&&!/^#(online|friends|leaders|join-)/.test(location.hash)) getNet().then(n=>{ S.net=S.net||n; if(S.net.auth.signedIn()){ S.uid=S.net.uid(); socialStart(); } }).catch(()=>{});
window.addEventListener("hashchange",()=>setTimeout(paintRejoin,0));
if("serviceWorker" in navigator&&(location.protocol==="https:"||location.hostname==="localhost")) window.addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));
/* a new version took over: reload once, but only when nobody is in the middle of a game */
if("serviceWorker" in navigator){ let had=!!navigator.serviceWorker.controller, pending=false;
  const reloadIfIdle=()=>{ if(pending&&(!location.hash||location.hash==="#")&&!S.code){ pending=false; location.reload(); } };
  navigator.serviceWorker.addEventListener("controllerchange",()=>{ if(!had){ had=true; return; } pending=true; reloadIfIdle(); });
  window.addEventListener("hashchange",()=>setTimeout(reloadIfIdle,50)); }
window.addEventListener("beforeunload",()=>{});
if(/^#(online|duel|whoami|career|worldcup|xi|degrees|challenges|leaders|friends|profile|u-[A-Za-z0-9_-]+|join-[A-Z]{5})$/.test(location.hash)&&typeof route==="function") setTimeout(route,0);
})();
