/* 3D heads for the penalty scene.
   A photo head is a closed mesh: the front follows the relief measured from the photo, the back is hair and nape.
   The shader can open the mouth, blink, move the brows and light up the eyes. */
import * as THREE from '../vendor/three.module.min.js';

const NA=96, NR=24, BR=12, TW=416, TH=512;
const b64=s=>{ const b=atob(s), a=new Uint8Array(b.length); for(let i=0;i<b.length;i++) a[i]=b.charCodeAt(i); return new Int16Array(a.buffer); };

export function headGeometry(d){
  const z=b64(d.z), pos=[], uv=[], kind=[], idx=[], k=d.h*TH/TW;     // kind: 0 front, 1 back
  const add=(x,y,zz,back)=>{ pos.push(x,y,zz); const u=d.c[0]+x*k, v=d.c[1]-y*d.h; uv.push(u,v); kind.push(back); return pos.length/3-1; };
  const th=j=>j/NA*Math.PI*2, zc=z[0]/8000;
  const c0=add(0,0,zc,0), ring=[];
  for(let i=0;i<NR;i++){ const r=Math.pow((i+1)/NR,.92), row=[]; for(let j=0;j<NA;j++) row.push(add(r*d.R[j]*Math.sin(th(j)),r*d.R[j]*Math.cos(th(j)),z[1+i*NA+j]/8000,0)); ring.push(row); }
  const quad=(a,b)=>{ for(let j=0;j<NA;j++){ const n=(j+1)%NA; idx.push(a[j],a[n],b[j],a[n],b[n],b[j]); } };
  for(let j=0;j<NA;j++) idx.push(c0,ring[0][(j+1)%NA],ring[0][j]);
  for(let i=0;i<NR-1;i++) quad(ring[i],ring[i+1]);
  // the back: starts at the rim, drops behind the ears, rounds off at the crown
  const back=[]; for(let i=0;i<=BR;i++){ const t=i/BR, row=[]; for(let j=0;j<NA;j++){ const a=th(j), dn=Math.max(0,-Math.cos(a)), ed=z[1+(NR-1)*NA+j]/8000, w=i===0?d.R[j]:d.S[j]*Math.pow(Math.cos(Math.max(0,t-.06)/.94*Math.PI/2),.82-.5*dn);
      const zz=ed*(1-t)-(i===0?0:.035)-(.44-.13*dn)*Math.sin(t*Math.PI/2); if(i===BR) continue; row.push(add(w*Math.sin(a),w*Math.cos(a)+t*.02,zz,1)); } if(i<BR) back.push(row); }
  const c1=add(0,.02,-.475,1);
  for(let i=0;i<BR-1;i++) quad(back[i],back[i+1]);
  for(let j=0;j<NA;j++) idx.push(back[BR-1][j],back[BR-1][(j+1)%NA],c1);
  const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3)); g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2)); g.setAttribute('kind',new THREE.Float32BufferAttribute(kind,1)); g.setIndex(idx); g.computeVertexNormals();
  // rim vertices exist twice (front and back texture): share one normal so no seam shows
  const N=g.attributes.normal, a=new THREE.Vector3(), b=new THREE.Vector3(); for(let j=0;j<NA;j++){ const p=ring[NR-1][j], q=back[0][j]; a.fromBufferAttribute(N,p); b.fromBufferAttribute(N,q); a.add(b).normalize(); N.setXYZ(p,a.x,a.y,a.z); N.setXYZ(q,a.x,a.y,a.z); }
  return g;
}

const FACE_GLSL=`
  uniform vec3 uLip; uniform vec4 uMouth; uniform vec2 uEye[8]; uniform vec3 uIris[2]; uniform vec2 uBrowP[4]; uniform vec4 uExpr; uniform float uGlow, uGlass, uSmile;
  // uMouth: left x, right x, chin y, open; uExpr: blink, brows up, angry, -
  float gInside, gTeeth, gTongue, gLash;
  vec2 faceWarp(vec2 p){
    gInside=0.; gTeeth=0.; gTongue=0.; gLash=0.; float soft=mix(1.,.3,uGlass);
    for(int i=0;i<2;i++){ vec2 m=uBrowP[i*2], n=uBrowP[i*2+1]; vec2 d=(p-m)*vec2(1.,1.35), e=(p-n)*vec2(1.,1.35);
      p.y+=soft*uExpr.y*exp(-dot(d,d)/.0052); p.y-=soft*uExpr.z*exp(-dot(e,e)/.0026); p.x+=(i==0?-1.:1.)*soft*uExpr.z*.5*exp(-dot(e,e)/.0026); }
    for(int i=0;i<2;i++){ vec2 a=uEye[i*4], u=uEye[i*4+1], b=uEye[i*4+2], l=uEye[i*4+3]; float s=(p.x-a.x)/(b.x-a.x); if(s>0.&&s<1.){ float h=4.*s*(1.-s), base=mix(a.y,b.y,s), mid=(a.y+b.y)*.5, yU=base+h*(u.y-mid), yL=base+h*(l.y-mid), lid=.028, yC=mix(yU,yL,uExpr.x);
        if(p.y>yU-lid&&p.y<yC){ gLash=smoothstep(.006,.0,yC-p.y)*uExpr.x; p.y=yU-lid+(p.y-(yU-lid))*lid/(yC-yU+lid); } } }
    float xm=(uMouth.x+uMouth.y)*.5, hw=(uMouth.y-uMouth.x)*.52, w=1.-(p.x-xm)*(p.x-xm)/(hw*hw), y=uLip.x*p.x*p.x+uLip.y*p.x+uLip.z, d=p.y-y;
    if(uMouth.w>.003&&w>0.&&d>0.){ float gap=uMouth.w*pow(w,.55), D=uMouth.z-y;
      if(d<gap){ float t=d/gap; gInside=1.; gTeeth=smoothstep(.12,.45,w)*(1.-smoothstep(.010,.019,d))*smoothstep(.02,.05,uMouth.w)*(1.-uSmile); gTongue=smoothstep(.55,.75,t)*smoothstep(.1,.4,w); }
      else p.y=y+(d-gap)*D/max(.02,D-gap); }
    return p; }
`;
export function headMaterial(d,tex){
  const m=new THREE.MeshStandardMaterial({map:tex,roughness:.82,metalness:0});
  const v2=a=>new THREE.Vector2(a[0],a[1]);
  const U=m.userData.u={uLip:{value:new THREE.Vector3(...d.lip)},uMouth:{value:new THREE.Vector4(d.mouth[0][0],d.mouth[1][0],d.mouth[2][1],0)},uEye:{value:d.eye.flat().map(v2)},uIris:{value:d.iris.map(i=>new THREE.Vector3(...i))},uBrowP:{value:d.brow.flat().map(v2)},uExpr:{value:new THREE.Vector4(0,0,0,0)},uGlow:{value:0},uGlass:{value:d.g},uSmile:{value:d.t||0},uFill:{value:.42}};
  m.onBeforeCompile=s=>{ Object.assign(s.uniforms,U);
    s.vertexShader=s.vertexShader.replace('#include <common>',`#include <common>
      attribute float kind; varying float vKind; varying vec2 vFace; uniform vec3 uLip; uniform vec4 uMouth;`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
      vKind=kind; vFace=uv; { float y=uLip.x*uv.x*uv.x+uLip.y*uv.x+uLip.z, xm=(uMouth.x+uMouth.y)*.5, f=smoothstep(0.,1.,(uv.y-y)/max(.05,uMouth.z-y)), g=exp(-pow((uv.x-xm)/.2,2.)); transformed.y-=uMouth.w*.62*f*g; transformed.z-=uMouth.w*.25*f*g; }`);
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying float vKind; varying vec2 vFace; uniform float uFill;'+FACE_GLSL)
      .replace('#include <map_fragment>',`vec2 fp=vFace; vec3 fc; float inside=0.; vec3 eyeGlow=vec3(0.);
        if(vKind<.5){ fp=faceWarp(fp); inside=gInside; fc=texture2D(map,vec2(fp.x*.66667,1.-fp.y)).rgb; fc*=1.-.75*gLash;
          if(gInside>.5){ fc=vec3(.05,.008,.008); fc=mix(fc,vec3(.36,.07,.07),gTongue); fc=mix(fc,vec3(.52,.49,.43),gTeeth); }
          for(int i=0;i<2;i++){ float r=length((vFace-uIris[i].xy)*vec2(1.,1.2308))/uIris[i].z; eyeGlow+=vec3(3.2,1.1,.18)*uGlow*(smoothstep(1.25,.2,r)+.35*smoothstep(4.,.4,r)); } }
        else fc=texture2D(map,vec2(.66667+clamp(vFace.x,.02,.98)*.33333,1.-clamp(vFace.y,.02,.98)*.5)).rgb;
        diffuseColor.rgb*=fc;`)
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance+=diffuseColor.rgb*uFill+eyeGlow;');
  };
  m.customProgramCacheKey=()=>'photohead';
  return m;
}
export function makeHead(d,tex){ const m=new THREE.Mesh(headGeometry(d),headMaterial(d,tex)); m.castShadow=true;
  const u=m.material.userData.u; m.face={mouth:v=>{u.uMouth.value.w=v*.105;},blink:v=>{u.uExpr.value.x=v;},brows:v=>{u.uExpr.value.y=v*.022;},angry:v=>{u.uExpr.value.z=v*.02;},glow:v=>{u.uGlow.value=v;},fill:v=>{u.uFill.value=v;}}; return m; }
