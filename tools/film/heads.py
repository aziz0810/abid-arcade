"""Step 2 of the 3D heads: a texture (front + generated back of the head) and a relief map for each portrait, written to faces/.
Usage: python heads.py <folder with portraits> [numbers]   (after landmarks.py, from the same folder)"""
import cv2, numpy as np, json, base64, sys, os
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import gaussian_filter1d
D=sys.argv[1].rstrip('/')+'/'; OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','faces')
TW,TH=416,512              # front tile
NA,NR=96,24                # contour samples, rings
GLASS={1,3}
WHO=[int(x) for x in sys.argv[2:]] or [1,2,3,4]          # which portraits to (re)build
rng=np.random.default_rng(7)
def box(a,r): return cv2.blur(a,(2*r+1,2*r+1),borderType=cv2.BORDER_REFLECT)
def guided(I,p,r,eps):
    mI,mp=box(I,r),box(p,r); cov=box(I*p,r)-mI*mp; var=box(I*I,r)-mI*mI; a=cov/(var+eps); b=mp-a*mI; return box(a,r)*I+box(b,r)
def bleed(img,mask,it=9):
    """push the inside colours outwards so the mesh edge never shows the photo's background"""
    f=img.astype(np.float32)*mask[...,None]; w=mask.astype(np.float32); out=f.copy(); W=w.copy()
    for k in range(it):
        s=2**k*1.2; bf=cv2.GaussianBlur(f,(0,0),s); bw=cv2.GaussianBlur(w,(0,0),s); need=W<.999; add=(bf/np.maximum(bw,1e-5)[...,None]); g=np.clip(bw*8,0,1)*(1-W)
        out+=add*g[...,None]; W+=g
    return out/np.maximum(W,1e-4)[...,None]
out=json.load(open(OUT+'/heads.json')) if len(WHO)<4 else {}; tiles=[]
for n in WHO:
    im=cv2.imdecode(np.fromfile(D+f'{n}.webp',np.uint8),1); H,Wd=im.shape[:2]; lm=np.load(f'model/lm{n}.npy').astype(np.float64); seg=np.load(f'model/seg{n}.npy').astype(np.float32)
    head=seg[1]+seg[3]+seg[5]*.9; m=(head>.5).astype(np.uint8); nl,lb,st,_=cv2.connectedComponentsWithStats(m); cx,cy=lm[1,:2].astype(int); m=(lb==lb[cy,cx])
    ang=np.arctan2(lm[263,1]-lm[33,1],lm[263,0]-lm[33,0]); c,s=np.cos(-ang),np.sin(-ang); R=np.array([[c,-s],[s,c]])
    ys,xs=np.where(m); q=(R@np.stack([xs,ys]).astype(np.float64)); x0,x1,y0,y1=np.percentile(q[0],.05),np.percentile(q[0],99.95),q[1].min(),q[1].max()
    S=min(476/(y1-y0),388/(x1-x0)); t=np.array([TW/2-(x0+x1)/2*S,TH/2-(y0+y1)/2*S]); A=np.hstack([R*S,t[:,None]])
    src=im.astype(np.float32); 
    if S<.8: src=cv2.GaussianBlur(src,(0,0),.45/S)
    T=cv2.warpAffine(src,A,(TW,TH),flags=cv2.INTER_LANCZOS4 if S>1 else cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).clip(0,255)
    Pm=cv2.warpAffine((head*cv2.dilate(m.astype(np.uint8),np.ones((9,9)))).astype(np.float32),A,(TW,TH)); 
    hair=cv2.warpAffine(seg[1],A,(TW,TH)); skin=cv2.warpAffine(seg[3],A,(TW,TH))
    L=np.zeros((478,3)); L[:,:2]=lm[:,:2]@(R*S).T+t; L[:,2]=lm[:,2]*S
    gray=cv2.cvtColor(T.astype(np.uint8),cv2.COLOR_BGR2GRAY).astype(np.float32)/255
    al=guided(gray,np.clip((Pm-.5)*2.2+.5,0,1),7,6e-4).clip(0,1); al=np.where(cv2.erode((Pm>.5).astype(np.uint8),np.ones((15,15)))>0,1,al); al=np.where(cv2.dilate((Pm>.5).astype(np.uint8),np.ones((13,13)))>0,al,0)
    core=cv2.erode((al>.6).astype(np.uint8),cv2.getStructuringElement(2,(7,7)))
    # even out the photo's own lighting so the stadium can light the face
    lab=cv2.cvtColor(T.astype(np.uint8),cv2.COLOR_BGR2LAB).astype(np.float32); sk=(skin>.6)&(core>0); Lc=lab[...,0]
    base=cv2.GaussianBlur(np.where(sk,Lc,0),(0,0),34)/np.maximum(cv2.GaussianBlur(sk.astype(np.float32),(0,0),34),1e-3); mu=Lc[sk].mean(); k=np.clip(cv2.GaussianBlur((skin*(core>0)).astype(np.float32),(0,0),3),0,1)
    Lc=Lc-(.55*(base-mu))*k; Lc=np.clip((Lc-mu)*1.05+mu+(152-mu)*(.75 if n!=2 else .6)*np.clip(k+.35,0,1),0,255); lab[...,0]=Lc
    for ch,tg in ((1,146),(2,150)): lab[...,ch]+= (tg-lab[...,ch][sk].mean())*.45*k
    ov=np.zeros((TH,TW),np.uint8); cv2.fillConvexPoly(ov,cv2.convexHull(L[:468,:2].astype(np.int32)),1); ear=cv2.GaussianBlur(((ov==0)&(skin>.5)).astype(np.float32),(0,0),4)*np.clip(skin*1.5,0,1)
    for ch,am in ((1,.8),(2,.6),(0,.45)): mm=lab[...,ch][sk&(ov>0)].mean(); lab[...,ch]+=(mm-lab[...,ch])*am*ear
    T=cv2.cvtColor(lab.clip(0,255).astype(np.uint8),cv2.COLOR_LAB2BGR).astype(np.float32)
    if S>1.2: T=(T+.7*(T-cv2.GaussianBlur(T,(0,0),2.2))).clip(0,255)
    F=bleed(T,core.astype(np.float32)); F=F*(1-core[...,None])+T*core[...,None]
    # outline around the bridge of the nose
    C=np.array([(L[234,0]+L[454,0])/2*.5+L[168,0]*.5,L[168,1]]); th=np.arange(NA)/NA*2*np.pi; dr=np.stack([np.sin(th),-np.cos(th)],1)   # clockwise from the top
    rr=np.arange(0,340,.5); Rc=np.zeros(NA)
    for j in range(NA):
        p=C+rr[:,None]*dr[j]; v=cv2.remap(al.astype(np.float32),p[:,0].astype(np.float32)[None],p[:,1].astype(np.float32)[None],cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)[0]; idx=np.where(v>.5)[0]; Rc[j]=rr[idx.max()]
    Rc=gaussian_filter1d(np.median(np.stack([np.roll(Rc,k) for k in (-1,0,1)]),0),.8,mode='wrap')
    # skull outline without the ears
    ovalR=[127,234,93,132,58,172]; ovalL=[356,454,323,361,288,397]; Rs=Rc.copy()
    ey0=min(L[127,1],L[356,1])-10; ey1=max(L[132,1],L[361,1])+14
    for side,ids in ((1,ovalL),(-1,ovalR)):
        js=[j for j in range(NA) if np.sign(dr[j,0])==side and ey0-12<(C+Rc[j]*dr[j])[1]<ey1+12]; a,b=min(js),max(js); ra,rb=Rc[(a-2)%NA],Rc[(b+2)%NA]
        for j in js: Rs[j]=min(Rc[j],np.interp(j,[a-2,b+2],[ra,rb])*.985)
    Hh=(Rc[0]+Rc[NA//2]); z0=(L[234,2]+L[454,2])/2; d=(z0-L[:,2])/Hh          # forward is positive, unit = head height
    edge=C+Rc[:,None]*dr; oval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]
    oa=np.arctan2(L[oval,0]-C[0],-(L[oval,1]-C[1]))%(2*np.pi); o=np.argsort(oa); od=np.interp(th,oa[o],d[oval][o],period=2*np.pi); oR=np.interp(th,oa[o],np.hypot(L[oval,0]-C[0],L[oval,1]-C[1])[o],period=2*np.pi)
    up=np.clip(-dr[:,1],0,1); dn=np.clip(dr[:,1],0,1); ed=np.where(dr[:,1]<0,.02+.10*up**1.5,np.minimum(od-.05,.02+ (od-.05)*dn**1.2))
    skip=set(range(468,478));
    if n in GLASS: skip|={7,33,133,144,145,153,154,155,157,158,159,160,161,163,173,246,249,263,362,373,374,380,381,382,384,385,386,387,388,390,398,466, 22,23,24,25,26,27,28,29,30,56,110,112,130,190,226,243,247,252,253,254,255,256,257,258,259,260,286,339,341,359,414,446,463,467,31,228,229,230,231,232,233,261,448,449,450,451,452,453}
    keep=[i for i in range(468) if i not in skip]; P=[L[keep,:2]]; Z=[d[keep]]; P.append(edge); Z.append(ed)
    for t in (.3,.6,.85):      # hair volume between hairline and outline, and the rounding of the jaw
        ok=Rc-oR>14; r=oR+(Rc-oR)*t; z=od+(ed-od)*t**1.55+.022*np.sin(np.pi*t)*up; P.append((C+r[:,None]*dr)[ok]); Z.append(z[ok])
    P=np.concatenate(P); Z=np.concatenate(Z); rbf=RBFInterpolator(P/100,Z,kernel='thin_plate_spline',smoothing=2e-4,neighbors=160)
    ri=np.linspace(0,1,NR+1)[1:]; ri=ri**.92; ring=C+(ri[:,None,None]*Rc[None,:,None])*dr[None]; zz=rbf(ring.reshape(-1,2)/100).reshape(NR,NA); zc=float(rbf(C[None]/100)[0]); zz[-1]=ed
    # back of the head: patches of his own hair flowing down, fading to skin at the nape
    hm=(hair>.8)&(cv2.erode((al>.9).astype(np.uint8),np.ones((9,9)))>0); hc=np.median(F[hm],0); sc=np.median(T[sk],0); ys,xs=np.where(hm); B=np.tile(hc,(TH,TW,1)).astype(np.float32); W=np.full((TH,TW,1),.02,np.float32); ps=34
    good=[(y,x) for y,x in zip(ys[::7],xs[::7]) if y-ps>=0 and y+ps<TH and x-ps>=0 and x+ps<TW and hm[y-ps:y+ps:6,x-ps:x+ps:6].mean()>.93] or [(y,x) for y,x in zip(ys[::7],xs[::7]) if ps<=y<TH-ps and ps<=x<TW-ps and hm[y-ps:y+ps:6,x-ps:x+ps:6].mean()>.7]
    fe=np.outer(np.hanning(2*ps),np.hanning(2*ps))[...,None].astype(np.float32); acc=B*W
    for i in range(900):
        y,x=good[rng.integers(len(good))]; pa=F[y-ps:y+ps,x-ps:x+ps]; pa=pa-pa.mean((0,1))*.8+hc*.8
        if rng.random()<.5: pa=pa[:,::-1]
        Y,X=rng.integers(ps,TH-ps),rng.integers(ps,TW-ps); acc[Y-ps:Y+ps,X-ps:X+ps]+=pa*fe; W[Y-ps:Y+ps,X-ps:X+ps]+=fe
    B=acc/W; st=cv2.GaussianBlur(rng.normal(0,1,(TH//6,TW)).astype(np.float32),(0,0),sigmaX=.7,sigmaY=2.2); st=cv2.resize(st,(TW,TH),interpolation=cv2.INTER_CUBIC); B=B+(st*22)[...,None]*(.4+B/255)
    yy,xx=np.mgrid[:TH,:TW]; nape=L[1,1]+(L[152,1]-L[1,1])*.28-((xx-C[0])/150.)**2*26; f=np.clip((yy-nape+34)/58,0,1)[...,None]; f=f*f*(3-2*f); f=np.clip(f+rng.normal(0,.12,(TH,TW,1))*np.sin(np.pi*f),0,1); B=B*(1-f)+(sc*.86)*f
    r=np.hypot(xx-C[0],yy-C[1]); a=np.arctan2(xx-C[0],-(yy-C[1]))%(2*np.pi); rl=r/np.interp(a,th,Rs,period=2*np.pi); e=np.clip((rl-.84)/.14,0,1)[...,None]*np.clip(hair*1.4,0,1)[...,None]; B=B*(1-e)+F*e
    B=B.clip(0,255).astype(np.uint8); at=np.zeros((TH,TW+TW//2,3),np.uint8); at[:,:TW]=F.clip(0,255); at[:TH//2,TW:]=cv2.resize(B,(TW//2,TH//2),interpolation=cv2.INTER_AREA); at[TH//2:,TW:]=sc.astype(np.uint8)
    cv2.imencode('.webp',at,[cv2.IMWRITE_WEBP_QUALITY,84])[1].tofile(f'{OUT}/h{n}.webp')
    U=lambda i:[round(float(L[i,0]/TW),4),round(float(L[i,1]/TH),4)]
    up_=[78,191,80,81,82,13,312,311,310,415,308]; lo_=[78,95,88,178,87,14,317,402,318,324,308]; pts=(L[up_,:2]*(0 if n==3 else .5)+L[lo_,:2]*(1 if n==3 else .5)); q=np.polyfit(pts[:,0]/TW,pts[:,1]/TH,2)
    z16=np.round(np.concatenate([[zc],zz.ravel()])*8000).astype('<i2'); hx=lambda c:'#%02x%02x%02x'%tuple(int(v) for v in c[::-1])
    out[str(n)]=dict(c=[round(float(C[0]/TW),4),round(float(C[1]/TH),4)],h=round(float(Hh/TH),4),R=[round(float(v/Hh),4) for v in Rc],S=[round(float(v/Hh),4) for v in Rs],z=base64.b64encode(z16.tobytes()).decode(),lip=[round(float(v),4) for v in q],mouth=[U(61),U(291),U(152)],eye=[[U(33),U(159),U(133),U(145)],[U(362),U(386),U(263),U(374)]],iris=[U(468)+[round(float(abs(L[471,0]-L[469,0])/2/TW),4)],U(473)+[round(float(abs(L[476,0]-L[474,0])/2/TW),4)]],brow=[[U(105),U(107)],[U(334),U(336)]],skin=hx(sc),hair=hx(hc),g=int(n in GLASS),t=int(n==3))
    v=at.copy(); pc=(C+Rc[:,None]*dr).astype(int); cv2.polylines(v,[pc],True,(0,255,0),1); cv2.polylines(v,[(C+Rs[:,None]*dr).astype(int)],True,(255,120,0),1)
    dm=np.zeros((TH,TW,3),np.uint8); zz8=np.clip((zz+.1)/.75*255,0,255); 
    for i in range(NR):
        for j in range(NA): cv2.circle(dm,tuple(ring[i,j].astype(int)),4,(int(zz8[i,j]),)*3,-1)
    tiles.append(np.vstack([v,np.hstack([dm,np.zeros((TH,TW//2,3),np.uint8)])])); print(n,'scale %.2f'%S,'skin',out[str(n)]['skin'],'hair',out[str(n)]['hair'],'depth %.2f..%.2f'%(zz.min(),zz.max()),'tris',2*NR*NA)
json.dump(out,open(OUT+'/heads.json','w'),separators=(',',':'))
