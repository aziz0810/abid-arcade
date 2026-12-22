/* The golden hand: a giant hand of light that stops the ball. The shape is described by distances and turned into one smooth mesh when the engine starts. */
import * as THREE from '../vendor/three.module.min.js';

/* right hand, palm towards +z, fingers up, thumb on +x; the palm is about one unit wide */
const cap=(p,a,b,r0,r1)=>{ const dx=b[0]-a[0], dy=b[1]-a[1], dz=b[2]-a[2], x=p[0]-a[0], y=p[1]-a[1], z=p[2]-a[2]; const h=Math.max(0,Math.min(1,(x*dx+y*dy+z*dz)/(dx*dx+dy*dy+dz*dz))); return Math.hypot(x-dx*h,y-dy*h,z-dz*h)-(r0+(r1-r0)*h); };
const smin=(a,b,k)=>{ const h=Math.max(k-Math.abs(a-b),0)/k; return Math.min(a,b)-h*h*k*.25; };
const FING=[[.43,.34,.59,1.10,.128,.100],[.145,.40,.19,1.30,.132,.104],[-.145,.38,-.21,1.20,.128,.100],[-.425,.28,-.60,.93,.112,.086]];
function dist(x,y,z){ const p=[x,y,z]; const qx=Math.abs(x)-.40, qy=Math.abs(y+.04)-.40, qz=Math.abs(z)-.055; let d=Math.hypot(Math.max(qx,0),Math.max(qy,0),Math.max(qz,0))+Math.min(Math.max(qx,qy,qz),0)-.135;
  d=smin(d,cap(p,[.30,-.36,.09],[.34,-.10,.11],.17,.15),.12); d=smin(d,cap(p,[0,-.42,0],[0,-1.5,-.02],.27,.36),.25);
  let f=9; for(const g of FING) f=Math.min(f,cap(p,[g[0],g[1],0],[g[2],g[3],0],g[4],g[5])); d=smin(d,f,.09); d=smin(d,smin(cap(p,[.38,-.26,.06],[.76,.10,.13],.155,.135),cap(p,[.76,.10,.13],[.93,.46,.10],.135,.105),.04),.10); return d; }

/* surface nets: one vertex per cell the surface passes through, one quad per crossed edge */
function mesh(c){ const lo=[-.92,-1.45,-.48], n=[Math.ceil(2.12/c),Math.ceil(2.95/c),Math.ceil(.96/c)], [X,Y,Z]=n, id=(i,j,k)=>i+X*(j+Y*k); const S=new Float32Array(X*Y*Z); for(let k=0;k<Z;k++) for(let j=0;j<Y;j++) for(let i=0;i<X;i++) S[id(i,j,k)]=dist(lo[0]+i*c,lo[1]+j*c,lo[2]+k*c);
  const V=new Int32Array(S.length).fill(-1), P=[], N=[], I=[];
  for(let k=0;k<Z-1;k++) for(let j=0;j<Y-1;j++) for(let i=0;i<X-1;i++){ let m=0, x=0, y=0, z=0; const q=[]; for(let a=0;a<8;a++) q.push(S[id(i+(a&1),j+(a>>1&1),k+(a>>2))]);
    for(let a=0;a<8;a++) for(let b=0;b<3;b++){ const e=a|(1<<b); if(e===a||(q[a]<0)===(q[e]<0)) continue; const t=q[a]/(q[a]-q[e]); x+=(a&1)+(b===0?t:0); y+=(a>>1&1)+(b===1?t:0); z+=(a>>2)+(b===2?t:0); m++; }
    if(!m) continue; const px=lo[0]+(i+x/m)*c, py=lo[1]+(j+y/m)*c, pz=lo[2]+(k+z/m)*c, h=.012; V[id(i,j,k)]=P.length/3; P.push(px,py,pz); const g=[dist(px+h,py,pz)-dist(px-h,py,pz),dist(px,py+h,pz)-dist(px,py-h,pz),dist(px,py,pz+h)-dist(px,py,pz-h)], l=Math.hypot(...g)||1; N.push(g[0]/l,g[1]/l,g[2]/l); }
  const quad=(a,b,d,e,flip)=>{ if(a<0||b<0||d<0||e<0) return; flip?I.push(a,d,b,a,e,d):I.push(a,b,d,a,d,e); };
  for(let k=1;k<Z-1;k++) for(let j=1;j<Y-1;j++) for(let i=1;i<X-1;i++){ const s=S[id(i,j,k)]<0; if(s!==(S[id(i+1,j,k)]<0)) quad(V[id(i,j-1,k-1)],V[id(i,j,k-1)],V[id(i,j,k)],V[id(i,j-1,k)],!s); if(s!==(S[id(i,j+1,k)]<0)) quad(V[id(i-1,j,k-1)],V[id(i-1,j,k)],V[id(i,j,k)],V[id(i,j,k-1)],!s); if(s!==(S[id(i,j,k+1)]<0)) quad(V[id(i-1,j-1,k)],V[id(i,j-1,k)],V[id(i,j,k)],V[id(i-1,j,k)],!s); }
  const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(P,3)); g.setAttribute('normal',new THREE.Float32BufferAttribute(N,3)); g.setIndex(I); return g; }

export class Hand{
  constructor(scene,fine,noise){ this.u={uT:{value:0},uA:{value:0},uCurl:{value:0},uD:{value:0},uHit:{value:new THREE.Vector3(0,.1,.2)},uHT:{value:9}};
    this.mesh=new THREE.Mesh(mesh(fine?.046:.062),new THREE.ShaderMaterial({uniforms:this.u,transparent:true,depthWrite:true,blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor,blendEquation:THREE.AddEquation,
      vertexShader:`uniform float uCurl,uT; varying vec3 o,n,e; void main(){ o=position; vec3 p=position, q=normal; float th=smoothstep(.50,.80,p.x)*step(p.y,.75)*(1.-smoothstep(.50,.72,p.y-(p.x-.5)*1.4));
          float s=max(0.,p.y-.34)*(1.-th); if(uCurl>.001&&s>0.){ float k=uCurl*2.75, a=k*s; p.y=.34+sin(a)/k-p.z*sin(a); p.z=(1.-cos(a))/k+position.z*cos(a); q=vec3(q.x,q.y*cos(a)-q.z*sin(a),q.y*sin(a)+q.z*cos(a)); p.x*=1.-uCurl*.16*min(1.,s); }
          p.x-=th*uCurl*.42; p.z+=th*uCurl*.50; p+=q*.012*sin(p.y*9.-uT*8.+p.x*5.);
          vec4 m=modelViewMatrix*vec4(p,1.); e=-m.xyz; n=normalMatrix*q; gl_Position=projectionMatrix*m; }`,
      fragmentShader:noise+`varying vec3 o,n,e; uniform float uT,uA,uD,uHT; uniform vec3 uHit; void main(){ float wr=smoothstep(-1.40,-.62,o.y); float d0=fbm(o.xy*3.6+o.z*2.+uT*.25); if(d0<uD*1.05) discard; float f=1.-abs(dot(normalize(n),normalize(e))), rim=f*f;
          float a=fbm(vec2(o.x*3.4+o.z*2.,o.y*2.4-uT*2.7)), b=n2(vec2(o.x*9.+a*3.,o.y*5.-uT*5.)); float flow=smoothstep(.42,.78,a)*.9+smoothstep(.72,.95,b)*.7;
          float line=smoothstep(.030,.0,abs(o.y-.12-.10*sin(o.x*3.4+.6)))+smoothstep(.030,.0,abs(o.y+.08-.16*o.x-.05*sin(o.x*6.)))+smoothstep(.030,.0,abs(length(o.xy-vec2(.46,-.34))-.36)); line*=step(.05,o.z)*smoothstep(.46,.36,abs(o.x))*step(-.42,o.y)*step(o.y,.40);
          vec3 c=vec3(.80,.27,.015)*(.26+.60*flow)+vec3(2.5,1.12,.13)*rim*1.15+vec3(2.0,1.1,.25)*(flow*.16+line*.50); float h=length(o-uHit); float r=exp(-pow((h-uHT*2.6)/.10,2.))*exp(-uHT*2.4)*.8+exp(-h*h*22.)*exp(-uHT*.8)*.30; c+=vec3(2.6,1.6,.5)*r; c+=vec3(4.5,2.6,.6)*smoothstep(uD*1.05+.09,uD*1.05,d0)*step(.001,uD);
          float k=uA*wr; gl_FragColor=vec4(c*k,min(.92,.46+.42*rim)*k); }`})); this.mesh.frustumCulled=false; this.mesh.visible=false; this.mesh.renderOrder=4; scene.add(this.mesh); }
  set(a,t){ this.mesh.visible=a>.01; this.u.uA.value=a; this.u.uT.value=t; }
}
