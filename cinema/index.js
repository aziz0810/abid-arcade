/* Entry point, loaded only when Deep Cut is opened.
   One engine is shared by every penalty: mounting moves its canvas into the page. While a shot plays, the picture opens
   into a cinema view over the page. The picture gets coarser by itself if the phone can't keep up. */
import * as THREE from '../vendor/three.module.min.js';
import {Stage,CANCEL} from './scene.js';
import {Moves} from './body.js';

const TIERS=[ // 0 light, 1 medium, 2 full
  {dpr:1.15,msaa:0,shadow:1024,crowd:.55,bloom:4,dof:false,fine:false,net:.40,parts:240,blades:0,clouds:14,men:8,px:650e3},
  {dpr:1.6,msaa:2,shadow:1024,crowd:.80,bloom:5,dof:true,fine:true,net:.31,parts:460,blades:2600,clouds:22,men:12,px:1000e3},
  {dpr:2,msaa:4,shadow:2048,crowd:1,bloom:6,dof:true,fine:true,net:.25,parts:760,blades:5200,clouds:32,men:15,px:1700e3},
];
const TEST=()=>window.__CINEMA_TEST||null, pause=ms=>new Promise(r=>setTimeout(r,ms));

let stage=null, canvas=null, box=null, owner=null, building=null, raf=0, last=0, scale=1, need=true, sleepT=0, assets=null, cine=null, ro=null, io=null, seen=true, wasMuted=null, warm=0, away=0;
const M={};

async function getAssets(){ const L=new THREE.TextureLoader(), base=new URL('../',import.meta.url).href; const tex=n=>L.loadAsync(base+`faces/h${n}.webp`).then(t=>{ t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=8; return t; }).catch(()=>null);
  const [mv,data,...t]=await Promise.all([fetch(base+'cinema/moves.bin').then(r=>{ if(!r.ok) throw new Error('moves'); return r.arrayBuffer(); }),fetch(base+'faces/heads.json').then(r=>{ if(!r.ok) throw new Error('heads'); return r.json(); }),tex(1),tex(2),tex(3),tex(4)]);
  try{ await Promise.race([Promise.all([document.fonts.load('900 60px "Big Shoulders Display"'),document.fonts.load('900 60px "Cairo"','ا')]),pause(1200)]); }catch(e){} return {moves:new Moves(mv),data,tex:t}; }

/* build the engine once; safe to call early and often */
export const isReady=()=>!!stage;
export function prepare(opt={}){ if(stage) return Promise.resolve(); if(building) return building; const quick=!!TEST();
  let made=null; building=(async()=>{ const level=TEST()?.tier??opt.tier??1; assets=assets||await getAssets(); canvas=document.createElement('canvas'); canvas.className='pen3-cv'; canvas.setAttribute('aria-hidden','true'); box=document.createElement('div'); box.className='pen3'; box.appendChild(canvas); const q=Object.assign({level,debug:quick},TIERS[level]);
    const s=made=new Stage(canvas,q,assets,opt); s.size(360,240,1); canvas.addEventListener('webglcontextlost',e=>{ e.preventDefault(); if(stage!==s) return; const o=owner; kill(); if(o&&o.lost) o.lost(); });
    for(let i=0;i<q.men;i++){ s.extra(i).group.visible=false; if(i%3===2&&!quick) await pause(0); }
    // draw everything once now, so nothing stutters the first time it appears
    const r=s.film.r; r.setRenderTarget(s.film.main); if(!quick&&r.compileAsync) await Promise.race([r.compileAsync(s.scene,s.C).catch(()=>{}),pause(4000)]); s.textures().forEach(t=>r.initTexture(t)); if(!quick) await pause(0);
    s.pool.forEach(p=>{ p.act(s.hold(p.pose,0,-3,0),0); p.update(.01); p.group.visible=true; }); s.step(.016); s.render(); s.pool.forEach(p=>{ p.group.visible=false; }); check(s);
    if(window.ResizeObserver){ ro=new ResizeObserver(()=>{ need=true; }); ro.observe(box); } if(window.IntersectionObserver){ io=new IntersectionObserver(l=>{ seen=l[l.length-1].isIntersecting; }); io.observe(box); } stage=s; scale=1; Object.assign(M,{n:0,sum:0,good:0,bad:0,limit:level?25:36,was:0,back:1,up:0,out:false}); /* the weakest phones aim for 30 a second and a sharper picture */ rest(180e3); })();
  return building=building.then(()=>{ building=null; },e=>{ building=null; if(!stage){ if(made) try{ made.dispose(); }catch(x){} box=canvas=null; } throw e; }); }
/* phones differ: every effect has to compile, and there has to be something in the picture. If not, the game draws its light version */
function check(s){ const r=s.film.r, g=r.getContext(); s.focus={at:5,pad:1,range:9,blur:.01}; s.views=[{scene:s.scene,camera:s.vs[0].c},{scene:s.scene,camera:s.vs[1].c,mask:[.13,-.13]}]; s.step(.016); s.render(); s.views=s.focus=null;
  const bad=r.info.programs.filter(p=>!g.getProgramParameter(p.program,g.LINK_STATUS)); if(bad.length) throw new Error(bad.length+' effects do not compile: '+String(g.getProgramInfoLog(bad[0].program)).slice(0,300));
  const px=new Uint8Array(1024), seen=()=>{ s.step(.016); s.render(); const w=g.drawingBufferWidth, h=g.drawingBufferHeight; let hi=0; for(const [x,y] of [[.2,.62],[.5,.62],[.75,.62],[.5,.3],[.5,.85]]){ g.readPixels(x*w|0,y*h|0,16,16,g.RGBA,g.UNSIGNED_BYTE,px); for(let i=0;i<1024;i++) if((i&3)<3&&px[i]>hi) hi=px[i]; } return hi>40; };
  if(seen()) return; if(s.q.msaa){ s.q.msaa=0; s.film.free(); s.film.w=0; s.size(361,240,1); if(seen()) return; } throw new Error('the picture stays black'); }

const rest=ms=>{ clearTimeout(sleepT); sleepT=setTimeout(()=>{ if(!owner) kill(); },ms); };
function kill(){ cancelAnimationFrame(raf); raf=0; clearTimeout(sleepT); closeCinema(true); if(ro){ ro.disconnect(); ro=null; } if(io){ io.disconnect(); io=null; } seen=true; const s=stage; stage=null; if(s) try{ s.dispose(); }catch(e){} if(box) box.remove(); box=canvas=null; owner=null; assets=null; }

/* ---------- the loop ---------- */
function fit(){ need=false; if(!stage||!box||!box.isConnected) return; const w=box.clientWidth, h=box.clientHeight; if(w<8||h<8){ need=true; return; } const d=Math.min(stage.q.dpr,window.devicePixelRatio||1), px=w*h*d*d, k=px>stage.q.px?Math.sqrt(stage.q.px/px):1; stage.size(w,h,d*k*scale); }
function frame(now){ raf=requestAnimationFrame(frame); tick(now).catch(e=>{ console.warn('Deep Cut 3D stopped:',e); const o=owner; kill(); if(o&&o.lost) o.lost(); }); }
async function tick(now){ if(!stage||!owner) return; const me=owner, host=me.host, el=now-last;
  if(!host.isConnected){ release(owner); return; }                                  // the page moved on
  if(document.hidden){ last=now; return; }
  if(!host.offsetParent){ last=now; away=away||now; if(cine) closeCinema(true); if(stage.waits.length&&stage.busy){ stage.cancel(); stage.busy=false; } if(now-away>400) stage.S.quiet(); if(now-away>25e3){ const o=owner; kill(); if(o.asleep) o.asleep(); } return; }       // another screen of the site is showing: stop, and free the memory if nobody comes back
  if(away){ away=0; stage.S.crowd(.6); }
  if(el<10.5) return;                                                                // 60 a second is plenty on a 120 Hz screen
  if(!stage.busy&&(el<30||!seen||(owner.sleepAt&&now>owner.sleepAt&&!need))){ if(!seen) last=now; return; }       // half speed while people think, nothing while it's off the screen, a still picture once it's over
  last=now; const mu=stage.opt.muted(); if(mu!==wasMuted){ wasMuted=mu; stage.S.mute(); if(!mu) stage.S.crowd(.9); }
  const t=Math.min(.25,el/1000), k=Math.ceil(t/.034), n=k*(me.ff?6:1); if(need) fit(); for(let i=0;i<n;i++){ stage.step(t/k); if(n>1){ for(let j=0;j<4;j++) await 0; if(!stage||owner!==me) return; } }       // several steps in one frame: the script gets its turn in between
  if(!TEST()?.blind) stage.render(); adapt(el); }
/* measured frame times decide how sharp the picture is */
function adapt(el,sim){ if((TEST()&&!sim)||!stage.busy||el>250) return; warm+=el; if(warm<900) return; M.n++; M.sum+=el; if(M.n<24) return; const avg=M.sum/M.n; M.n=M.sum=0;
  if(avg<21){ if(++M.good>=14&&scale<1&&M.up<5){ M.good=0; M.was=0; M.up++; scale=Math.min(1,scale*1.15); need=true; } return; } M.good=0; if(avg<M.limit) return;
  if(M.was&&avg>M.was*.9&&avg<36){ M.limit=38; M.was=0; scale=M.back; need=true; return; }                 // smaller but no faster: the phone itself is held at 30 frames
  if(scale>.56){ M.was=avg; M.back=scale; scale=Math.max(.55,scale*.8); need=true; }
  else if(!stage.trim){ stage.trim=true; stage.q.dof=false; stage.film.free(); stage.film.w=0; need=true; }
  else { const lv=stage.q.level, tell=n=>stage.opt.tooSlow&&stage.opt.tooSlow(n); if(++M.bad===2&&lv>0) tell(lv-1); if(M.bad>=4&&avg>55&&!M.out){ M.out=true; tell(lv>0?0:-1); } } }
document.addEventListener('visibilitychange',()=>{ const c=stage&&stage.S.c; if(c&&c.state!=='closed') (document.hidden?c.suspend():c.resume()).catch(()=>{}); });

/* ---------- cinema view ---------- */
function layout(){ if(!cine||!box) return; const vw=document.documentElement.clientWidth||innerWidth, vh=innerHeight; const wide=vh<=vw*1.05, top=wide?54:0, low=wide?Math.min(34,vh*.07):0; let w,h; if(wide){ h=Math.min(vh-top-low,vw*.96/1.78); w=h*1.78; } else { w=vw; h=Math.min(vh*.78,vw*1.5); } w=Math.round(w); h=Math.round(h); const x=Math.round((vw-w)/2), y=Math.round(top+(vh-top-low-h)/2); cine.shade.classList.toggle('wide',wide); Object.assign(box.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'}); cine.cap.style.bottom=(vh-y+(wide?9:12))+'px'; cine.ff.style.top=(y+h+(wide?4:10))+'px'; fit(); }
function openCinema(o){ if(cine||!box||!owner||!owner.host.offsetParent||TEST()?.inline) return; const el=(t,c,x)=>{ const e=document.createElement(t); if(c) e.className=c; if(x) e.textContent=x; return e; }; const shade=el('div','pen3-shade'), cap=el('div','pen3-cap'), ff=el('div','pen3-ff','▸▸'); if(o.caption) cap.append(el('b','',o.caption)); if(o.question) cap.append(el('span','',o.question)); shade.append(cap,ff);
  const speed=()=>{ if(owner&&owner.live&&!owner.ff){ owner.ff=true; ff.classList.add('on'); } }, key=e=>{ if(['Escape','Enter',' '].includes(e.key)){ e.preventDefault(); speed(); } }; const still=e=>e.preventDefault(); [shade,box].forEach(x=>{ x.addEventListener('pointerdown',speed); x.addEventListener('wheel',still,{passive:false}); }); addEventListener('keydown',key,true); addEventListener('resize',layout);
  cine={shade,cap,ff,off(){ if(box){ box.removeEventListener('pointerdown',speed); box.removeEventListener('wheel',still); } removeEventListener('keydown',key,true); removeEventListener('resize',layout); }}; document.documentElement.classList.add('pen3-lock'); box.classList.add('full'); document.body.append(shade,box); layout(); void shade.offsetWidth; shade.classList.add('on'); }
function closeCinema(now){ if(!cine) return; const c=cine; cine=null; c.off(); document.documentElement.classList.remove('pen3-lock'); c.shade.classList.remove('on'); setTimeout(()=>c.shade.remove(),now?0:380); if(!box) return; box.classList.remove('full'); box.removeAttribute('style'); if(owner&&owner.host.isConnected) owner.host.append(box); else box.remove(); need=true; }

/* the penalty is over: keep the engine warm for the next one, let it go if nobody comes back */
function release(me){ if(me.gone) return; me.gone=true; if(owner!==me) return; if(stage){ stage.cancel(); stage.busy=false; stage.S.quiet(); } closeCinema(true); owner=null; cancelAnimationFrame(raf); raf=0; if(box) box.remove(); rest(45e3); }

/* ---------- what the game uses ---------- */
export function attach(host,opt={}){ clearTimeout(sleepT); closeCinema(true); if(owner) owner.gone=true; const me=owner={host,live:false,ff:false,gone:false,sleepAt:0,lost:opt.lost,asleep:opt.asleep}; away=0; host.innerHTML=''; host.classList.add('pen3-host'); host.append(box); stage.cancel(); stage.busy=false; if(opt.first) stage.introN=0; stage.reset(false,opt.same); last=performance.now(); warm=0; need=true; if(!raf&&!TEST()?.manual) raf=requestAnimationFrame(frame); fit(); stage.S.crowd(.9);
  const run=async fn=>{ if(me.gone||!stage) return; me.sleepAt=0; try{ await fn(); }catch(e){ if(e!==CANCEL) throw e; } };
  return {
    intro:o=>run(()=>{ warm=0; return stage.intro(o||{}); }),
    shoot:o=>run(async()=>{ me.live=true; me.ff=false; warm=0; openCinema(o); try{ await stage.shoot(o); } finally{ me.live=me.ff=false; if(!me.gone){ closeCinema(false); me.sleepAt=performance.now()+7000; if(stage) stage.S.crowd(.6); } } }),
    reset(){ if(!me.gone&&stage){ me.sleepAt=0; stage.reset(); stage.busy=false; } },
    setTension(v){ if(!me.gone&&stage) stage.setTension(v); },
    get busy(){ return !me.gone&&!!stage&&stage.busy; },
    destroy(){ release(me); },
  }; }
export const debug={get stage(){ return stage; },kill,fit,get scale(){ return scale; },get cine(){ return cine; },get owner(){ return owner; },sim:el=>adapt(el,true)};
