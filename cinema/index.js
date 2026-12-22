/* Entry point, loaded only when Deep Cut is opened.
   One engine is shared by every penalty: mounting moves its canvas into the page. While a shot plays, the picture grows
   into a cinema view over the page. The picture gets coarser by itself if the phone can't keep up. */
import * as THREE from '../vendor/three.module.min.js';
import {Stage,CANCEL} from './scene.js';
import {Moves} from './body.js';

const TIERS=[ // 0 light, 1 medium, 2 full
  {dpr:1.15,msaa:0,shadow:1024,crowd:.55,bloom:4,dof:false,fine:false,net:.40,parts:240,blades:0,clouds:14,men:8},
  {dpr:1.6,msaa:2,shadow:1024,crowd:.80,bloom:5,dof:true,fine:true,net:.31,parts:460,blades:2600,clouds:22,men:12},
  {dpr:2,msaa:4,shadow:2048,crowd:1,bloom:6,dof:true,fine:true,net:.25,parts:760,blades:5200,clouds:32,men:15},
];
const ls={get(k,d){ try{ const v=localStorage.getItem(k); return v==null?d:JSON.parse(v); }catch(e){ return d; } },set(k,v){ try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){} }};
const TEST=()=>window.__CINEMA_TEST||null;

/* what the device can do; -1 means use the drawn version */
export function tier(){ const T=TEST(); if(T&&T.tier!=null) return T.tier; const c=document.createElement('canvas'); let g; try{ g=c.getContext('webgl2',{failIfMajorPerformanceCaveat:true}); }catch(e){} if(!g) return -1; const e=g.getExtension('WEBGL_debug_renderer_info'), n=String(e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER)); const big=g.getParameter(g.MAX_TEXTURE_SIZE)>=8192; const lose=g.getExtension('WEBGL_lose_context'); lose&&lose.loseContext();
  if(/swiftshader|llvmpipe|software|basic render/i.test(n)) return -1; let t=1; if(/apple/i.test(n)) t=2; else if(/adreno[^0-9]*(\d+)/i.test(n)){ const a=+RegExp.$1; t=a>=640?2:a>=610?1:a>=505?0:-1; } else if(/mali-g(\d+)/i.test(n)){ const a=+RegExp.$1; t=a>=700||(a>=76&&a<100)?2:a>=57?1:0; } else if(/mali|powervr|videocore/i.test(n)) t=0; else if(/xclipse|immortalis/i.test(n)) t=2; else if(/nvidia|geforce|radeon|amd|rtx/i.test(n)) t=2; else if(/intel/i.test(n)) t=1;
  if((navigator.deviceMemory||8)<=3) t=Math.min(t,0); if(!big) t=Math.min(t,0); const cap=ls.get('arc-dc3d-tier',null); if(cap!=null) t=Math.min(t,cap); return t; }

let stage=null, canvas=null, box=null, owner=null, building=null, raf=0, last=0, scale=1, slowN=0, fastN=0, warmT=0, sleepT=0, assets=null, shade=null, cap=null;

async function getAssets(){ const L=new THREE.TextureLoader(), base=new URL('../',import.meta.url).href; const tex=n=>L.loadAsync(base+`faces/h${n}.webp`).then(t=>{ t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=8; return t; }).catch(()=>null); const [mv,data,...t]=await Promise.all([fetch(base+'cinema/moves.bin').then(r=>{ if(!r.ok) throw new Error('moves'); return r.arrayBuffer(); }),fetch(base+'faces/heads.json').then(r=>r.json()).catch(()=>({})),tex(1),tex(2),tex(3),tex(4)]); try{ await Promise.race([Promise.all([document.fonts.load('900 60px "Big Shoulders Display"'),document.fonts.load('900 60px "Cairo"','ا')]),new Promise(r=>setTimeout(r,1200))]); }catch(e){} return {moves:new Moves(mv),data,tex:t}; }

/* build the engine once; safe to call early and often */
export function prepare(opt={}){ if(stage) return Promise.resolve(stage); if(building) return building; return building=(async()=>{ const t=tier(); if(t<0) throw new Error('no 3d'); assets=assets||await getAssets(); canvas=document.createElement('canvas'); canvas.className='pen-cv pen3-cv'; canvas.setAttribute('aria-hidden','true'); box=document.createElement('div'); box.className='pen3'; box.appendChild(canvas); const q=Object.assign({level:t,debug:!!TEST()},TIERS[t]); const s=new Stage(canvas,q,assets,opt);
    canvas.addEventListener('webglcontextlost',e=>{ e.preventDefault(); if(stage===s){ const o=owner; kill(); if(o&&o.lost) o.lost(); } }); s.size(360,240,1); await new Promise(r=>setTimeout(r,0)); for(let i=0;i<q.men;i++){ s.extra(i).group.visible=false; if(i%4===3&&!TEST()) await new Promise(r=>setTimeout(r,0)); }
    // draw everything once now, so nothing stutters the first time it appears
    try{ s.film.r.setRenderTarget(s.film.main); if(s.film.r.compileAsync&&!TEST()) await Promise.race([s.film.r.compileAsync(s.scene,s.C),new Promise(r=>setTimeout(r,2500))]); }catch(e){} s.pool.forEach(p=>{ p.act(s.hold(p.pose,0,-3,0),0); p.update(.01); p.group.visible=true; }); s.step(.016); s.render(); s.pool.forEach(p=>{ p.group.visible=false; }); stage=s; scale=1; return s; })().catch(e=>{ building=null; throw e; }).then(s=>{ building=null; return s; }); }

function kill(){ cancelAnimationFrame(raf); raf=0; clearTimeout(sleepT); closeCinema(true); if(stage){ const s=stage; stage=null; try{ s.dispose(); }catch(e){} } if(box) box.remove(); box=canvas=null; owner=null; }

/* ---------- the loop ---------- */
function fit(){ if(!stage||!box||!box.isConnected) return; const w=box.clientWidth, h=box.clientHeight; if(w<8||h<8) return; const d=Math.min(stage.q.dpr,window.devicePixelRatio||1); const px=w*h*d*d, lim=[650e3,1000e3,1700e3][stage.q.level], k=px>lim?Math.sqrt(lim/px):1; stage.size(w,h,d*k*scale); }
function frame(now){ raf=requestAnimationFrame(frame); if(!stage||!owner) return; const el=now-last; if(shade&&(!owner.host.isConnected||!owner.host.offsetParent)){ closeCinema(true); stage.cancel(); stage.S.quiet(); } if(!box.isConnected||document.hidden||(!shade&&!owner.host.offsetParent)){ last=now; return; } if(!stage.busy&&el<30) return; // half rate while people think
  last=now; const rdt=Math.min(.055,el/1000); const n=owner.ff?6:1; for(let i=0;i<n;i++) stage.step(rdt); fit(); stage.render(); adapt(el); }
/* frame times decide how sharp the picture is */
function adapt(el){ if(TEST()||!stage.busy||el>260){ return; } warmT+=el; if(warmT<1200) return; if(el>27) slowN+=el>45?2:1; else slowN=Math.max(0,slowN-.6); fastN=el<18.5?fastN+1:0; if(slowN>26){ slowN=0; if(scale>.56) scale=Math.max(.55,scale*.82); else if(!stage.trim){ stage.trim=true; stage.W.key.shadow.autoUpdate=false; stage.q.dof=false; stage.film.q.dof=false; stage.film.free(); stage.film.w=0; ls.set('arc-dc3d-tier',Math.max(0,stage.q.level-1)); } else if(el>62&&stage.q.level===0) ls.set('arc-dc3d-slow',(ls.get('arc-dc3d-slow',0)|0)+1); } if(fastN>420&&scale<1&&!stage.trim){ fastN=0; scale=Math.min(1,scale*1.12); } }

/* ---------- cinema view ---------- */
function openCinema(host,o){ if(shade||!box||TEST()?.inline) return; const r=box.getBoundingClientRect(), vw=document.documentElement.clientWidth, vh=window.innerHeight; host.style.height=r.height+'px'; const portrait=vh>vw*1.05; let w,h; if(portrait){ w=vw; h=Math.min(vh*.80,vw*1.42); } else { w=Math.min(vw*.96,vh*.90*1.78); h=w/1.78; } const x=(vw-w)/2, y=(vh-h)/2;
  shade=document.createElement('div'); shade.className='pen3-shade'; cap=document.createElement('div'); cap.className='pen3-cap'; if(o.caption){ const b=document.createElement('b'); b.textContent=o.caption; cap.appendChild(b); } if(o.question){ const s=document.createElement('span'); s.textContent=o.question; cap.appendChild(s); } const ff=document.createElement('div'); ff.className='pen3-ff'; ff.textContent='▸▸'; shade.append(cap,ff); document.body.append(shade); box.classList.add('full'); Object.assign(box.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',transition:'none'}); document.body.append(box); document.documentElement.classList.add('pen3-lock'); cap.style.bottom=(vh-y+14)+'px'; ff.style.top=(y+h+12)+'px'; const speed=()=>{ if(owner&&owner.live){ owner.ff=true; ff.classList.add('on'); } }; shade.addEventListener('pointerdown',speed); box.addEventListener('pointerdown',box._sp=speed); void box.offsetWidth; box.style.transition=''; Object.assign(box.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'}); shade.classList.add('on'); }
function closeCinema(now){ if(!shade) return; const s=shade; shade=null; document.documentElement.classList.remove('pen3-lock'); s.classList.remove('on'); setTimeout(()=>s.remove(),now?0:420); if(box&&box._sp){ box.removeEventListener('pointerdown',box._sp); box._sp=null; } const back=()=>{ if(!box) return; box.classList.remove('full'); box.removeAttribute('style'); if(owner&&owner.host.isConnected){ owner.host.append(box); owner.host.style.height=''; } else box.remove(); }; if(now||!owner||!owner.host.isConnected){ back(); return; } const r=owner.host.getBoundingClientRect(); Object.assign(box.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'}); const o=owner; clearTimeout(box._bk); box._bk=setTimeout(()=>{ if(owner===o&&!shade) back(); },400); }

/* ---------- what the game uses ---------- */
export function attach(host,opt={}){ clearTimeout(sleepT); closeCinema(true); if(owner) owner.gone=true; const me=owner={host,live:false,ff:false,lost:opt.lost}; host.innerHTML=''; host.classList.add('pen','pen3-host'); host.append(box); stage.opt.muted=opt.muted||stage.opt.muted; if(opt.first) stage.introN=0; stage.reset(); stage.busy=false; last=performance.now(); slowN=fastN=warmT=0; if(!raf&&!TEST()?.manual) raf=requestAnimationFrame(frame); fit();
  const guard=async fn=>{ if(me.gone||!stage) return; try{ await fn(); }catch(e){ if(e!==CANCEL) throw e; } };
  return {
    intro:o=>guard(()=>stage.intro(o||{})),
    shoot:o=>guard(async()=>{ me.live=true; me.ff=false; warmT=0; openCinema(host,o); try{ await stage.shoot(o); } finally{ me.live=me.ff=false; if(!me.gone){ closeCinema(false); if(stage) stage.S.crowd(.7); } } }),
    reset(){ if(!me.gone&&stage){ stage.reset(); stage.busy=false; } },
    setTension(v){ if(!me.gone&&stage) stage.setTension(v); },
    get busy(){ return !me.gone&&!!stage&&stage.busy; },
    /* keep the engine warm for the next round, let it go if nobody comes back */
    destroy(){ if(me.gone) return; me.gone=true; if(stage){ stage.cancel(); stage.busy=false; stage.S.quiet(); } closeCinema(true); if(owner===me){ owner=null; cancelAnimationFrame(raf); raf=0; if(box) box.remove(); clearTimeout(sleepT); sleepT=setTimeout(kill,45000); } },
  }; }
export const debug={get stage(){ return stage; },kill,get scale(){ return scale; }};
