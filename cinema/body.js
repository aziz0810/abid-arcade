/* Players: one smooth body shared by everyone, bent by 17 bones. A pose is the hips' position, three orientations
   (hips, chest, head) and ten directions (arms, legs, feet), so captured motion and hand-made poses mix freely. */
import * as THREE from '../vendor/three.module.min.js';

const V=THREE.Vector3, Q=THREE.Quaternion;
export const LEN={th:.42,sh:.40,ua:.285,fa:.255};
const PELVIS=0,SPINE=1,CHEST=2,NECK=3,HEAD=4,UAL=5,FAL=6,HAL=7,UAR=8,FAR=9,HAR=10,THL=11,SHL=12,FTL=13,THR=14,SHR=15,FTR=16, NB=17;
const D={ual:0,fal:1,uar:2,far:3,thl:4,shl:5,thr:6,shr:7,ftl:8,ftr:9};
const FOOT_A=.44;                                   // slope from ankle to toe when standing
const S45=Math.SQRT1_2, HIPY=.90, HX=.095, SHY=1.415, SHX=.185;

/* ---------- the body mesh, built from rings ---------- */
export const PART={skin:0,shirt:1,trim:2,shorts:3,socks:4,boots:5,glove:6,hair:7,sleeve:8};
function builder(){
  const pos=[],uv=[],part=[],si=[],sw=[],idx=[];
  const vert=(p,u,v,pt,w)=>{ pos.push(p[0],p[1],p[2]); uv.push(u,v); part.push(pt); const s=w.slice().sort((a,b)=>b[1]-a[1]).slice(0,4), t=s.reduce((a,b)=>a+b[1],0); for(let i=0;i<4;i++){ si.push(s[i]?s[i][0]:0); sw.push(s[i]?s[i][1]/t:0); } return pos.length/3-1; };
  /* rings: {c, r:[a,b], w:[[bone,weight]] or a function of the place on the ring, v, e} ; U,V span the ring plane */
  function tube(rings,seg,pt,U,Vv,o={}){
    const rows=rings.map((g,k)=>{ const row=[]; for(let i=0;i<=seg;i++){ const a=i/seg*Math.PI*2, ex=g.e||1, ca=Math.cos(a), sa=Math.sin(a), x=Math.sign(ca)*Math.pow(Math.abs(ca),ex)*g.r[0], y=Math.sign(sa)*Math.pow(Math.abs(sa),ex)*g.r[1]*(g.flat&&sa<0?g.flat:1);
        row.push(vert([g.c[0]+U[0]*x+Vv[0]*y,g.c[1]+U[1]*x+Vv[1]*y,g.c[2]+U[2]*x+Vv[2]*y],o.uv?1-i/seg:-1,g.v!=null?g.v:k/(rings.length-1),g.p!=null?g.p:pt,typeof g.w==='function'?g.w(x,y):g.w)); } return row; });
    const n=new V(), a=new V(), b=new V(), c=new V(), P=(t,i)=>t.fromArray(pos,i*3); const mk=Math.max(0,(rows.length>>1)-1); P(a,rows[mk][0]); P(b,rows[mk][1]); P(c,rows[mk+1][0]); n.crossVectors(b.clone().sub(a),c.clone().sub(a)); const out=a.clone().sub(new V(...rings[mk].c)); const flip=n.dot(out)<0;
    for(let k=0;k<rows.length-1;k++) for(let i=0;i<seg;i++){ const A=rows[k][i],B_=rows[k][i+1],C=rows[k+1][i],E=rows[k+1][i+1]; flip?idx.push(B_,A,C,B_,C,E):idx.push(A,B_,C,B_,E,C); }
    for(const [end,row] of [[0,rows[0]],[1,rows[rows.length-1]]]) if(o.cap&&o.cap[end]){ const g=rings[end?rings.length-1:0], m=vert(g.c,-1,g.v!=null?g.v:end,g.p!=null?g.p:pt,g.w); for(let i=0;i<seg;i++) (flip!==!!end)?idx.push(m,row[i],row[i+1]):idx.push(m,row[i+1],row[i]); }
    return rows;
  }
  function done(){ const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3)); g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2)); g.setAttribute('part',new THREE.Float32BufferAttribute(part,1)); g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(si,4)); g.setAttribute('skinWeight',new THREE.Float32BufferAttribute(sw,4)); g.setIndex(idx); g.computeVertexNormals();
    // vertices in the same place with the same material share a normal (tube seams)
    const N=g.attributes.normal, M=new Map(); for(let i=0;i<part.length;i++){ const k=pos.slice(i*3,i*3+3).map(x=>Math.round(x*2e4)).join()+'|'+part[i]; let s=M.get(k); if(!s) M.set(k,s=[0,0,0,[]]); s[0]+=N.getX(i); s[1]+=N.getY(i); s[2]+=N.getZ(i); s[3].push(i); }
    for(const s of M.values()){ const l=Math.hypot(s[0],s[1],s[2])||1; for(const i of s[3]) N.setXYZ(i,s[0]/l,s[1]/l,s[2]/l); }
    g.setAttribute('bind',g.attributes.position.clone()); return g; }
  return {tube,vert,done,pos,idx,uv,part,si,sw};
}
const mixW=(a,b,t)=>t<=0?[[a,1]]:t>=1?[[b,1]]:[[a,1-t],[b,t]];
function bodyGeometry(withHead,gloves,q){
  const b=builder(), X=[1,0,0], Y=[0,1,0], Z=[0,0,1], sg=q?14:10;
  // shirt
  const T=[[.800,.192,.146],[.83,.188,.142],[.90,.172,.127],[.99,.153,.111],[1.09,.152,.108],[1.19,.164,.115],[1.29,.178,.121],[1.36,.190,.120],[1.405,.196,.110],[1.437,.172,.098],[1.465,.124,.086],[1.492,.082,.073],[1.508,.069,.066]];
  const hem=y=>(x)=>{ const k=Math.max(0,Math.min(1,(Math.abs(x)-.03)/.11)), a=k*k*(3-2*k)*Math.max(0,Math.min(.68,(.95-y)*4.6)); return a>.01?[[PELVIS,1-a],[x>0?THL:THR,a]]:[[PELVIS,1]]; };      // the hem follows the legs, so the shorts stay under it
  b.tube([{c:[0,.83,0],r:[.12,.09],w:[[PELVIS,1]],v:0}].concat(T.map(([y,rx,rz])=>({c:[0,y,y>1.4?-.018*(y-1.4)/.09:.006*Math.sin((y-.85)*5)],r:[rx,rz],e:.88,v:Math.max(0,(y-.815)/.693),w:y<.94?hem(y):y<.98?[[PELVIS,1]]:y<1.12?mixW(PELVIS,SPINE,(y-.96)/.12):y<1.28?mixW(SPINE,CHEST,(y-1.1)/.16):[[CHEST,1]]}))).concat([{c:[0,1.514,-.02],r:[.060,.058],p:PART.trim,w:[[CHEST,1]],v:1}]),q?20:14,PART.shirt,X,Z,{uv:1});
  // neck
  b.tube([{c:[0,1.45,-.02],r:[.064,.064],w:[[CHEST,1]]},{c:[0,1.50,-.014],r:[.062,.062],w:[[CHEST,.5],[NECK,.5]]},{c:[0,1.55,-.006],r:[.060,.062],w:[[NECK,1]]},{c:[0,1.63,-.002],r:[.058,.062],w:[[NECK,.3],[HEAD,.7]]}],sg,PART.skin,X,Z);
  // shorts
  b.tube([[.92,.120,.088],[.87,.150,.110],[.83,.160,.119],[.79,.150,.115],[.76,.10,.09]].map(([y,rx,rz])=>({c:[0,y,0],r:[rx,rz],e:.9,w:[[PELVIS,1]]})),q?18:12,PART.shorts,X,Z);
  for(const s of [1,-1]){ const TH=s>0?THL:THR,SH=s>0?SHL:SHR,FT=s>0?FTL:FTR,UA=s>0?UAL:UAR,FA=s>0?FAL:FAR,HA=s>0?HAL:HAR, x=y=>s*(HX+.004*(HIPY-y)*2);
    b.tube([[.90,.060,.085,.15],[.86,.074,.106,.5],[.80,.092,.112,.9],[.73,.095,.104,1],[.66,.097,.103,1],[.625,.098,.104,1],[.61,.099,.105,1],[.605,.070,.074,1]].map(([y,rx,rz,t],i)=>({c:[x(y),y,.002],r:[rx,rz],p:i===6?PART.trim:undefined,w:mixW(PELVIS,TH,t)})),sg,PART.shorts,X,Z);
    // thigh and knee, sock, boot
    b.tube([[.70,.078,.084,0],[.60,.071,.078,0],[.54,.060,.066,.12],[.50,.055,.060,.38],[.475,.054,.059,.55],[.45,.051,.054,.75],[.42,.050,.052,1]].map(([y,rx,rz,t])=>({c:[x(y),y,y<.56&&y>.44?.006:0],r:[rx,rz],w:mixW(TH,SH,t)})),sg,PART.skin,X,Z);
    b.tube([[.425,.050,.053,1,1],[.432,.057,.060,.95,1],[.402,.058,.063,1,1],[.39,.057,.063,1,0],[.34,.058,.066,1,0],[.28,.053,.060,1,0],[.20,.043,.048,1,0],[.13,.039,.044,1,0],[.09,.040,.046,1,0]].map(([y,rx,rz,t,tr],i)=>({c:[x(y),y,y<.4&&y>.2?-.010:-.004],r:[rx,rz],p:tr?PART.trim:undefined,w:i>6?mixW(SH,FT,(i-6)*.45):mixW(TH,SH,t)})),sg,PART.socks,X,Z);
    const fx=s*(HX+.012); b.tube([[-.085,.022,.020,.030],[-.075,.034,.040,.044],[-.04,.040,.056,.060],[.01,.043,.052,.056],[.06,.047,.040,.044],[.11,.048,.031,.034],[.15,.042,.025,.027],[.178,.028,.018,.020],[.188,.010,.009,.012]].map(([z,rx,ry,cy])=>({c:[fx,cy,z],r:[rx,ry],e:.9,w:[[FT,1]]})),sg,PART.boots,X,Y,{cap:[1,1]});
    // arm in the bind pose points 45 degrees down
    const a=[s*S45,-S45,0], n=[S45,s*S45,0], at=d=>[s*SHX+a[0]*d,SHY+a[1]*d,-.018], k=gloves?1.7:1.28;
    b.tube([[-.09,.020,.030,0],[-.06,.044,.056,0],[-.03,.058,.070,.15],[.0,.066,.076,.45],[.04,.069,.076,.85],[.09,.066,.070,1],[.14,.066,.068,1],[.158,.067,.069,1],[.161,.048,.050,1]].map(([d,r1,r2,t],i)=>({c:at(d),r:[r1,r2],p:i===7?PART.trim:undefined,w:mixW(CHEST,UA,t)})),sg,PART.sleeve,n,Z);
    b.tube([[.08,.052,.054,0],[.16,.052,.056,0],[.22,.047,.049,.1],[.265,.043,.045,.35],[.29,.045,.045,.6],[.33,.049,.046,.95],[.40,.044,.040,1],[.47,.035,.030,1],[.54,.030,.025,1],[.56,.030,.024,1]].map(([d,r1,r2,t])=>({c:at(d),r:[r1,r2],w:mixW(UA,FA,t)})),sg,PART.skin,n,Z);
    b.tube([[.53,.020,.018],[.55,.022*k,.017*k],[.58,.026*k,.016*k],[.62,.030*k,.018*k],[.66,.030*k,.017*k],[.70,.026*k,.014*k],[.73,.018*k,.010*k]].map(([d,r1,r2])=>({c:at(d),r:[r2,r1],e:.9,w:mixW(FA,HA,d<.56?.5:1)})),q?10:8,gloves?PART.glove:PART.skin,n,Z,{cap:[0,1]});
    const th=d=>{ const p=at(.585+d*1.05); return [p[0],p[1],p[2]+.020*k+d*.36]; }; b.tube([[-.012,.010],[.015,.0125],[.038,.0115],[.052,.006]].map(([d,r])=>({c:th(d),r:[r*k,r*k],w:[[HA,1]]})),6,gloves?PART.glove:PART.skin,n,Z,{cap:[0,1]});
  }
  if(withHead){ // a simple sculpted head for everyone who isn't one of the crew
    const nu=q?26:18, nv=q?18:13, cy=1.66, cz=.018, K=1.2, row=(hair)=>{ const R=[]; for(let j=0;j<=nv;j++){ const v=j/nv*Math.PI, l=[]; for(let i=0;i<=nu;i++){ const u=i/nu*Math.PI*2; let x=Math.sin(v)*Math.cos(u), y=Math.cos(v), z=Math.sin(v)*Math.sin(u); const low=Math.max(0,-y), f=Math.max(0,z);
          let px=x*.078*(1-.26*low*low-.06*low), py=y*.118, pz=z*(z>0?.092:.104)*(1-.10*low); if(z>0) pz+=.012*low*f;
          if(hair){ const line=.052-.085*Math.min(1,Math.max(0,-z*1.5+.42)), h=Math.min(1,Math.max(0,(py-line)/.022)), g=.965+.115*h; px*=g; py*=g+.02*h; pz*=g; }
          else pz+=.024*Math.exp(-(px*px)/.00016-(py+.014)*(py+.014)/.00042)*f-.006*Math.exp(-Math.pow((Math.abs(px)-.031)/.014,2)-Math.pow((py-.016)/.012,2))*f;
          l.push(b.vert([px*K,cy+py*K,cz+pz*K],-1,0,hair?PART.hair:PART.skin,[[HEAD,1]])); } R.push(l); } for(let j=0;j<nv;j++) for(let i=0;i<nu;i++){ const A=R[j][i],B_=R[j][i+1],C=R[j+1][i],E=R[j+1][i+1]; b.idx.push(A,B_,C,B_,E,C); } };
    row(false); row(true);
    for(const s of [1,-1]) b.tube([[-.012,.010,.016],[0,.017,.027],[.010,.014,.024],[.014,.006,.012]].map(([d,r1,r2])=>({c:[s*(.079*K+d*.6),cy-.004,cz-.012-d*.7],r:[r1*1.1,r2*1.1],w:[[HEAD,1]]})),8,PART.skin,Z,Y,{cap:[0,1]});
  }
  return b.done();
}
const GEO={}; const geo=(h,g,q)=>GEO[[h,g,q]]||(GEO[[h,g,q]]=bodyGeometry(h,g,q));

/* ---------- shirts ---------- */
export function shirtTexture({base,dark,trim,num,name,style,front,size=512}){
  const c=document.createElement('canvas'); c.width=c.height=size; const g=c.getContext('2d'); g.scale(size/512,size/512); const bg=g.createLinearGradient(0,0,0,512); bg.addColorStop(0,base); bg.addColorStop(1,dark||base); g.fillStyle=bg; g.fillRect(0,0,512,512);
  g.globalAlpha=.16; g.fillStyle='#000'; if(style==='diag') for(let i=-8;i<18;i++){ g.beginPath(); g.moveTo(i*42,0); g.lineTo(i*42+20,0); g.lineTo(i*42-120,512); g.lineTo(i*42-140,512); g.fill(); }
  if(style==='zig') for(let y=-30;y<540;y+=46){ g.beginPath(); g.moveTo(0,y); for(let x=0;x<=512;x+=32) g.lineTo(x,y+((x/32)&1?20:0)); for(let x=512;x>=0;x-=32) g.lineTo(x,y+18+((x/32)&1?20:0)); g.fill(); }
  if(style==='hoop'){ g.globalAlpha=.9; g.fillStyle=trim; g.fillRect(0,250,512,34); }
  g.globalAlpha=1; g.fillStyle=trim; for(const x of [0,256]) g.fillRect(x-7,0,14,512);
  g.textAlign='center'; g.textBaseline='middle'; const F='"Big Shoulders Display",Impact,sans-serif'; g.fillStyle=style==='zig'?'#0b1220':'#fff';
  if(num!=null){ g.font='900 210px '+F; g.save(); g.translate(128,300); g.scale(.72,1); g.fillText(num,0,0); g.restore(); } if(name){ g.font='800 48px '+F; g.save(); g.translate(128,150); g.scale(.86,1); g.fillText(name,0,0,150); g.restore(); }
  if(front!==false){ g.font='900 58px '+F; g.save(); g.translate(384,285); g.scale(.8,1); g.fillText('DEEP',0,-26); g.fillText('CUT',0,26); g.restore(); g.beginPath(); g.moveTo(428,150); g.lineTo(456,150); g.lineTo(456,174); g.lineTo(442,190); g.lineTo(428,174); g.closePath(); g.fillStyle=trim; g.fill(); }
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.wrapS=THREE.RepeatWrapping; t.anisotropy=4; return t; }

export const KITS={
  taker:{shirt:'#d11f2b',dark:'#8f0f1b',trim:'#ffffff',shorts:'#f4f6fa',socks:'#d11f2b',boots:'#f5d90a',glove:'#fff',style:'diag'},
  rival:{shirt:'#1f55e0',dark:'#12307f',trim:'#ffd21f',shorts:'#0f2258',socks:'#1f55e0',boots:'#e9edf5',glove:'#fff',style:'hoop'},
  keeper:{shirt:'#b9f11c',dark:'#6fa800',trim:'#0b1220',shorts:'#10182a',socks:'#b9f11c',boots:'#ff5a1f',glove:'#f2f5fa',style:'zig'},
};
function kitMaterial(kit,o){
  const m=new THREE.MeshStandardMaterial({roughness:.78,metalness:0}), C=c=>new THREE.Color(c);
  const U=m.userData.u={uPal:{value:[C(o.skin||'#c98d62'),C(kit.shirt),C(kit.trim),C(kit.shorts),C(kit.socks),C(kit.boots),C(kit.glove),C(o.hair||'#17100b'),C(kit.shirt).lerp(C(kit.dark),.12)]},uShirt:{value:o.tex},uWind:{value:0},uT:{value:0},uGasp:{value:0},uRim:{value:new THREE.Color(0,0,0)}};
  m.onBeforeCompile=s=>{ Object.assign(s.uniforms,U);
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute float part; attribute vec3 bind; flat varying float vPart; varying vec2 vU; varying vec3 vB; uniform float uWind,uT;')
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        vPart=part; vU=uv; vB=bind; { float cl=step(.5,part)*step(part,1.5)*smoothstep(1.25,.85,bind.y)+step(7.5,part)*smoothstep(.2,.33,abs(bind.x))+step(2.5,part)*step(part,3.5)*smoothstep(.85,.62,bind.y)*.8;
          float w=sin(bind.y*21.+uT*17.+bind.x*9.)*.6+sin(bind.x*33.-uT*23.+bind.z*19.)*.4; transformed+=normal*(w*.011*uWind+.004*uWind)*cl; }`);
    s.fragmentShader=s.fragmentShader.replace('#include <common>',`#include <common>
        flat varying float vPart; varying vec2 vU; varying vec3 vB; uniform vec3 uPal[9]; uniform sampler2D uShirt; uniform float uGasp; uniform vec3 uRim;
        float hh(vec3 p){ return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453); }
        float vn(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(hh(i),hh(i+vec3(1,0,0)),f.x),mix(hh(i+vec3(0,1,0)),hh(i+vec3(1,1,0)),f.x),f.y),mix(mix(hh(i+vec3(0,0,1)),hh(i+vec3(1,0,1)),f.x),mix(hh(i+vec3(0,1,1)),hh(i+vec3(1,1,1)),f.x),f.y),f.z); }`)
      .replace('#include <map_fragment>',`int pt=int(vPart+.5); vec3 pc=uPal[0]; if(pt==1) pc=vU.x>=0.?texture2D(uShirt,vU).rgb:uPal[1]; else if(pt==2) pc=uPal[2]; else if(pt==3) pc=uPal[3]; else if(pt==4) pc=uPal[4]; else if(pt==5) pc=mix(uPal[5],vec3(.02),step(vB.y,.016)); else if(pt==6) pc=mix(uPal[6],uPal[1]*.8,step(.5,fract(vB.y*22.))*.55); else if(pt==7) pc=uPal[7]*(.75+.5*vn(vB*vec3(160.,30.,160.))); else if(pt==8) pc=uPal[8];
        if(pt==0&&vB.y>1.575&&vB.z>.045){ vec2 f=vec2(abs(vB.x),vB.y-1.679)/1.09; float e=length((f-vec2(.034,0.))*vec2(1.,1.7)), ir=length(f-vec2(.034,0.)); pc=mix(pc,vec3(.86),smoothstep(.0145,.0125,e)); pc=mix(pc,vec3(.05,.03,.02),smoothstep(.0074,.006,ir)*smoothstep(.0145,.0125,e));
          float br=smoothstep(.0042,.0022,abs(f.y-.0205+.22*max(0.,f.x-.036)))*smoothstep(.012,.016,f.x)*smoothstep(.055,.049,f.x); pc=mix(pc,uPal[7],br*.85);
          vec2 mo=vec2(vB.x,vB.y-1.597+.004*uGasp)/1.09; float ml=smoothstep(.0032+.0*uGasp,.0012,abs(mo.y+mo.x*mo.x*3.))*smoothstep(.027,.022,abs(mo.x))*(1.-uGasp), og=smoothstep(1.,.8,length(mo/vec2(.015,.021)))*uGasp; pc=mix(pc,vec3(.33,.12,.10),ml*.75); pc=mix(pc,vec3(.05,.01,.01),og); }
        diffuseColor.rgb*=pc;`)
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        if(pt==1||pt==3||pt==8){ float n=vn(vB*vec3(16.,9.,16.))+.5*vn(vB*vec3(34.,17.,34.)+7.); vec3 dx=dFdx(-vViewPosition), dy=dFdy(-vViewPosition), r1=cross(dy,normal), r2=cross(normal,dx); float dt=dot(dx,r1); vec3 gr=sign(dt)*(dFdx(n)*r1+dFdy(n)*r2); normal=normalize(abs(dt)*normal-gr*.009); }`)
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\n{ float fr=pow(1.-max(0.,dot(normal,normalize(vViewPosition))),2.6); totalEmissiveRadiance+=uRim*fr; }');
  }; m.customProgramCacheKey=()=>'kit'; return m;
}

/* ---------- poses ---------- */
export class Pose{ constructor(){ this.p=new V(0,.94,0); this.q=[new Q(),new Q(),new Q()]; this.d=[]; for(let i=0;i<10;i++) this.d.push(new V(0,-1,0)); this.d[D.ftl].set(0,-Math.sin(FOOT_A),Math.cos(FOOT_A)); this.d[D.ftr].copy(this.d[D.ftl]); }
  copy(o){ this.p.copy(o.p); for(let i=0;i<3;i++) this.q[i].copy(o.q[i]); for(let i=0;i<10;i++) this.d[i].copy(o.d[i]); return this; }
  mix(o,t){ if(t<=0) return this; if(t>=1) return this.copy(o); this.p.lerp(o.p,t); for(let i=0;i<3;i++) this.q[i].slerp(o.q[i],t); for(let i=0;i<10;i++){ const a=this.d[i], b=o.d[i]; if(a.dot(b)<-.96) a.x+=.05; a.lerp(b,t).normalize(); } return this; }
  /* mix only the arms (or only the legs) */
  mixPart(o,t,from,to){ for(let i=from;i<to;i++) this.d[i].lerp(o.d[i],t).normalize(); return this; }
  turn(yaw,x=0,z=0,y=0){ T_q.setFromAxisAngle(UP,yaw); this.p.applyQuaternion(T_q); this.p.x+=x; this.p.z+=z; this.p.y+=y; for(const q of this.q) q.premultiply(T_q); for(const d of this.d) d.applyQuaternion(T_q); return this; }
  mirror(){ this.p.x*=-1; for(const q of this.q){ q.y*=-1; q.z*=-1; } for(const d of this.d) d.x*=-1; for(const [a,b] of [[0,2],[1,3],[4,6],[5,7],[8,9]]){ const t=this.d[a]; this.d[a]=this.d[b]; this.d[b]=t; } return this; }
}
const UP=new V(0,1,0), T_q=new Q(), t1=new V(), t2=new V(), t3=new V(), t4=new V(), q1=new Q(), q2=new Q(), m1=new THREE.Matrix4();

/* captured motion */
export class Moves{ constructor(buf){ const n=new DataView(buf).getUint32(0,true); this.h=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,4,n))); this.a=new Int16Array(buf,4+n); }
  len(c){ const h=this.h[c]; return (h.n-1)/h.fps; }
  /* time in seconds; loops wrap; returns out */
  get(c,t,out){ const h=this.h[c]; let f=t*h.fps; const N=h.n-1; f=h.loop?((f%N)+N)%N:Math.max(0,Math.min(N,f)); const i=Math.min(N-1,Math.floor(f)), k=f-i, a=this.a, A=(h.o+i)*45, B_=A+45, L=j=>a[A+j]*(1-k)+a[B_+j]*k; out.p.set(L(0)/1000,L(1)/1000,L(2)/1000);
    for(let q=0;q<3;q++){ const o=3+q*4; let s=0; for(let j=0;j<4;j++) s+=a[A+o+j]*a[B_+o+j]; const g=s<0?-1:1, M=j=>a[A+o+j]*(1-k)+g*a[B_+o+j]*k; out.q[q].set(M(0),M(1),M(2),M(3)).normalize(); }
    for(let d=0;d<10;d++){ const o=15+d*3; out.d[d].set(L(o),L(o+1),L(o+2)).normalize(); } return out; }
}
/* two-bone reach: directions of the upper and lower limb so the end lands on target; pole says which way the joint bends */
export function reach(from,target,a,b,pole,o1,o2){ t1.subVectors(target,from); let d=t1.length(); const m=(a+b)*.998; if(d>m) d=m; if(d<Math.abs(a-b)+.02) d=Math.abs(a-b)+.02; t1.normalize(); t2.copy(pole).addScaledVector(t1,-pole.dot(t1)); if(t2.lengthSq()<1e-6) t2.set(0,0,1).addScaledVector(t1,-t1.z); t2.normalize(); const c=(a*a+d*d-b*b)/(2*a*d), s=Math.sqrt(Math.max(0,1-c*c)); o1.copy(t1).multiplyScalar(c).addScaledVector(t2,s).normalize(); t3.copy(from).addScaledVector(o1,a); o2.copy(from).addScaledVector(t1,d).sub(t3).normalize(); }

/* ---------- a player ---------- */
const bindInv=[]; { const J=[[0,.95,0],[0,1.06,-.005],[0,1.22,-.01],[0,1.47,-.02],[0,1.56,0]]; const add=p=>bindInv.push(new THREE.Matrix4().makeTranslation(-p[0],-p[1],-p[2])); J.forEach(add);
  for(const s of [1,-1]){ const at=d=>[s*(SHX+S45*d),SHY-S45*d,-.018]; add(at(0)); add(at(LEN.ua)); add(at(LEN.ua+LEN.fa)); } for(const s of [1,-1]){ add([s*HX,HIPY,0]); add([s*(HX+.004),HIPY-LEN.th,0]); add([s*(HX+.006),HIPY-LEN.th-LEN.sh,0]); } }
const A0=[new V(S45,-S45,0),new V(-S45,-S45,0)], H0=A0.map(a=>new V().crossVectors(a,new V(0,0,1)).normalize()), DN=new V(0,-1,0), PX=new V(1,0,0);
const armBase=A0.map((a,i)=>{ const y=a.clone().negate(), x=H0[i], z=new V().crossVectors(x,y); return new THREE.Matrix4().makeBasis(x,y,z).transpose(); });
export class Player{
  constructor(o){ const kit=o.kit; this.o=o; this.pose=new Pose(); this.from=new Pose(); this.tmp=new Pose(); this.fade=0; this.fadeT=1;
    const g=geo(!o.face,!!o.gloves,!!o.fine), tex=o.tex||shirtTexture({base:kit.shirt,dark:kit.dark,trim:kit.trim,num:o.num,name:o.name,style:kit.style,size:o.fine||o.face?512:256}); this.mat=kitMaterial(kit,{skin:o.skin,hair:o.hair,tex}); this.u=this.mat.userData.u;
    this.bones=[]; for(let i=0;i<NB;i++){ const b=new THREE.Bone(); b.matrixAutoUpdate=false; b.matrixWorldAutoUpdate=false; this.bones.push(b); }
    this.mesh=new THREE.SkinnedMesh(g,this.mat); this.mesh.frustumCulled=false; this.mesh.bind(new THREE.Skeleton(this.bones,bindInv.map(m=>m.clone())),new THREE.Matrix4()); this.mesh.castShadow=true; this.mesh.receiveShadow=!!o.fine;
    this.group=new THREE.Group(); this.group.add(this.mesh); this.joint={}; for(const k of ['head','neck','shL','shR','elL','elR','haL','haR','hiL','hiR','knL','knR','anL','anR','toL','toR','chest']) this.joint[k]=new V();
    if(o.face){ this.head=o.face; this.head.matrixAutoUpdate=false; this.group.add(this.head); } this.headScale=o.headScale||.305; this.look=null; this.lookW=0; this.clock=Math.random()*9; this.blinkAt=1+Math.random()*3; }
  /* switch motion: fn(pose,t) fills a pose in world space */
  act(fn,fade=.18){ if(this.fn&&fade>0){ this.from.copy(this.pose); this.fade=fade; this.fadeT=0; } else this.fadeT=this.fade=1; this.fn=fn; this.t=0; return this; }
  update(dt){ this.clock+=dt; this.u.uT.value=this.clock; if(!this.fn) return; this.t+=dt; this.fn(this.pose,this.t,dt); if(this.fadeT<this.fade){ this.fadeT+=dt; const k=Math.min(1,this.fadeT/this.fade), e=k*k*(3-2*k); this.tmp.copy(this.from).mix(this.pose,e); this.pose.copy(this.tmp); } this.solve(dt);
    if(this.head&&this.head.face){ this.blinkAt-=dt; const b=this.blinkAt<0?Math.max(0,1-Math.abs(this.blinkAt+.07)/.07):0; if(this.blinkAt<-.14) this.blinkAt=1.4+Math.random()*3.2; this.head.face.blink(Math.max(b,this.shut||0)); } }
  set(i,p,q){ m1.makeRotationFromQuaternion(q); m1.setPosition(p); this.bones[i].matrixWorld.copy(m1); }
  solve(dt=0){ const P=this.pose, J=this.joint, [qp,qc,qh]=P.q;
    if(this.look){ // turn the head towards something, within what a neck can do
      t1.copy(this.look).sub(J.head).normalize(); q1.copy(qc).invert(); t1.applyQuaternion(q1); const yaw=Math.max(-1.25,Math.min(1.25,Math.atan2(t1.x,t1.z))), pit=Math.max(-.75,Math.min(.95,Math.asin(Math.max(-1,Math.min(1,t1.y))))); q2.setFromEuler(new THREE.Euler(-pit,yaw,0,'YXZ')); this.lookW=Math.min(1,this.lookW+dt*4); this.lookQ=this.lookQ||q2.clone(); this.lookQ.slerp(q2,Math.min(1,dt*9)); q2.copy(this.lookQ).premultiply(qc); qh.slerp(q2,this.lookW*(this.lookMax??.9)); } else { this.lookW=0; this.lookQ=null; }
    this.set(PELVIS,P.p,qp); q1.copy(qp).slerp(qc,.5); t4.set(0,.11,-.005).applyQuaternion(qp).add(P.p); this.set(SPINE,t4,q1); J.chest.set(0,.16,-.005).applyQuaternion(q1).add(t4); this.set(CHEST,J.chest,qc); J.neck.set(0,.25,-.01).applyQuaternion(qc).add(J.chest); q1.copy(qc).slerp(qh,.5); this.set(NECK,J.neck,q1); J.head.set(0,.09,.02).applyQuaternion(q1).add(J.neck); this.set(HEAD,J.head,qh);
    for(let s=0;s<2;s++){ const sg=s?-1:1, up=P.d[s?D.uar:D.ual], fo=P.d[s?D.far:D.fal], sh=s?J.shR:J.shL, el=s?J.elR:J.elL, ha=s?J.haR:J.haL; sh.set(sg*SHX,.195,-.008).applyQuaternion(qc).add(J.chest); // hinge of the elbow
      t1.copy(A0[s]).applyQuaternion(qc); q1.setFromUnitVectors(t1,up); t2.copy(H0[s]).applyQuaternion(qc).applyQuaternion(q1); t3.crossVectors(up,fo); const l=t3.length(); if(l>.08&&t3.dot(t2)>0) t2.lerp(t3.divideScalar(l),Math.min(1,(l-.08)/.3)); t2.addScaledVector(up,-t2.dot(up)).normalize();
      this.limb(s?UAR:UAL,sh,up,t2,armBase[s]); el.copy(sh).addScaledVector(up,LEN.ua); t4.copy(t2).addScaledVector(fo,-t2.dot(fo)).normalize(); this.limb(s?FAR:FAL,el,fo,t4,armBase[s]); ha.copy(el).addScaledVector(fo,LEN.fa); this.limb(s?HAR:HAL,ha,fo,t4,armBase[s]);
      const th=P.d[s?D.thr:D.thl], sn=P.d[s?D.shr:D.shl], ft=P.d[s?D.ftr:D.ftl], hi=s?J.hiR:J.hiL, kn=s?J.knR:J.knL, an=s?J.anR:J.anL, to=s?J.toR:J.toL; hi.set(sg*HX,-.05,0).applyQuaternion(qp).add(P.p);
      t1.copy(DN).applyQuaternion(qp); q1.setFromUnitVectors(t1,th); t2.copy(PX).applyQuaternion(qp).applyQuaternion(q1); t3.crossVectors(th,sn); const L=t3.length(); if(L>.1&&t3.dot(t2)>0) t2.lerp(t3.divideScalar(L),Math.min(.85,(L-.1)/.4)); t2.addScaledVector(th,-t2.dot(th)).normalize();
      this.limb(s?THR:THL,hi,th,t2); kn.copy(hi).addScaledVector(th,LEN.th); t4.copy(t2).addScaledVector(sn,-t2.dot(sn)).normalize(); this.limb(s?SHR:SHL,kn,sn,t4); an.copy(kn).addScaledVector(sn,LEN.sh); to.copy(an).addScaledVector(ft,.17);
      // foot: remove the resting slope so a flat foot is flat
      t2.copy(t4).addScaledVector(ft,-t4.dot(ft)).normalize(); t3.crossVectors(ft,t2); const ca=Math.cos(FOOT_A), sa=Math.sin(FOOT_A); t1.copy(ft).multiplyScalar(ca).addScaledVector(t3,sa); t3.multiplyScalar(ca).addScaledVector(ft,-sa); m1.makeBasis(t2,t3,t1); m1.setPosition(an); this.bones[s?FTR:FTL].matrixWorld.copy(m1); }
    if(this.head){ const h=this.head, k=this.headScale; q1.copy(qh); t1.set(0,.0+k*.40,.022).applyQuaternion(qh).add(J.head); h.matrix.compose(t1,q1,t2.set(k,k,k)); h.matrixWorldNeedsUpdate=true; J.face=(J.face||new V()).copy(t1); }
    this.mesh.skeleton.update(); }
  limb(i,p,dir,hinge,base){ t3.copy(dir).negate(); const z=limbZ.crossVectors(hinge,t3); m1.makeBasis(hinge,t3,z); if(base) m1.multiply(base); m1.setPosition(p); this.bones[i].matrixWorld.copy(m1); }
  dispose(){ this.mat.dispose(); if(!this.o.tex) this.u.uShirt.value.dispose(); this.mesh.skeleton.dispose(); }
}
const limbZ=new V();
