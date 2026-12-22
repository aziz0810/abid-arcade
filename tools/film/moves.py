"""Retarget the chosen CMU motion-capture takes to the game's skeleton and pack them (see cinema/README.md)."""
import numpy as np, json, struct, sys, os
from scipy.ndimage import gaussian_filter1d
from bvh import load
LEN=dict(th=.42,sh=.40,ua=.285,fa=.255); HIP=np.array([.095,-.05,0]); ANK=.08
def quat(R):
    out=np.zeros((len(R),4)); 
    for i,M in enumerate(R):
        t=np.trace(M)
        if t>0: s=np.sqrt(t+1)*2; q=[(M[2,1]-M[1,2])/s,(M[0,2]-M[2,0])/s,(M[1,0]-M[0,1])/s,s/4]
        else:
            k=int(np.argmax(np.diag(M))); a,b,c=k,(k+1)%3,(k+2)%3; s=np.sqrt(max(1e-9,1+M[a,a]-M[b,b]-M[c,c]))*2; q=[0]*4; q[a]=s/4; q[b]=(M[b,a]+M[a,b])/s; q[c]=(M[c,a]+M[a,c])/s; q[3]=(M[c,b]-M[b,c])/s
        out[i]=q
    for i in range(1,len(out)):
        if out[i]@out[i-1]<0: out[i]*=-1
    return out/np.linalg.norm(out,axis=1,keepdims=True)
U=lambda v:v/np.maximum(1e-9,np.linalg.norm(v,axis=-1,keepdims=True))
def qr(q,v):
    x,y,z,w=np.moveaxis(q,-1,0); u=np.stack([x,y,z],-1); v=np.broadcast_to(v,u.shape); return v+2*np.cross(u,np.cross(u,v)+w[...,None]*v)
SEG=[('LeftArm','LeftForeArm'),('LeftForeArm','LeftHand'),('RightArm','RightForeArm'),('RightForeArm','RightHand'),('LeftUpLeg','LeftLeg'),('LeftLeg','LeftFoot'),('RightUpLeg','RightLeg'),('RightLeg','RightFoot'),('LeftFoot','LeftToeBase'),('RightFoot','RightToeBase')]
def take(m,a,z):
    b=load(m); a0=max(1,a-12); z0=min(b.F-1,z+12); P=gaussian_filter1d(b.P[a0:z0+1],1.4,axis=0,mode='nearest'); i=b.i; R=b.R[a0:z0+1]
    q=np.stack([gaussian_filter1d(quat(R[:,i[n]]),1.4,axis=0,mode='nearest') for n in ('Hips','Spine1','Head')],1); q/=np.linalg.norm(q,axis=2,keepdims=True)
    d=np.stack([U(P[:,i[c]]-P[:,i[p]]) for p,c in SEG],1)
    legs=np.linalg.norm(P[:,i['LeftLeg']]-P[:,i['LeftUpLeg']],axis=1).mean()+np.linalg.norm(P[:,i['LeftFoot']]-P[:,i['LeftLeg']],axis=1).mean(); k=(LEN['th']+LEN['sh'])/legs
    p=P[:,i['Hips']]*k
    # lowest contact point of the performer, scaled, then the same for our skeleton: lift or lower the hips to match
    src=np.min(np.stack([P[:,i[n]][:,1] for n in ('LeftFoot','RightFoot','LeftToeBase','RightToeBase','LeftHand','RightHand','Head')],1)*k-np.array([.075,.075,.02,.02,.03,.03,.12]),1); fl=np.percentile(src,8); src=np.maximum(0,src-fl)
    J=[]
    for s,(t,h,f) in ((1,(4,5,8)),(-1,(6,7,9))):
        hip=p+qr(q[:,0],HIP*np.array([s,1,1])); kn=hip+d[:,t]*LEN['th']; an=kn+d[:,h]*LEN['sh']; to=an+d[:,f]*.15; J+=[an[:,1]-.075,to[:,1]-.02]
        sh=p+qr(q[:,1],np.array([.185*s,.465,-.02])); ha=sh+d[:,0 if s>0 else 2]*LEN['ua']+d[:,1 if s>0 else 3]*(LEN['fa']+.06); J.append(ha[:,1]-.03)
    J.append((p+qr(q[:,1],np.array([0,.5,0]))+qr(q[:,2],np.array([0,.2,0])))[:,1]-.12); J+=[p[:,1]-.115,(p+qr(q[:,1],np.array([0,.28,0])))[:,1]-.12]; low=np.min(np.stack(J,1),1); p=p.copy(); p[:,1]+=gaussian_filter1d(src-low,2,mode='nearest')
    c=a-a0; n=z-a+1; return dict(p=p[c:c+n],q=q[c:c+n],d=d[c:c+n],raw=P[c:c+n],i=i,k=k)
def yaw(T,ang,org):
    C,S=np.cos(ang),np.sin(ang); M=np.array([[C,0,S],[0,1,0],[-S,0,C]]); T['p']=(T['p']-org)@M.T; T['d']=T['d']@M.T; h=np.array([0,np.sin(ang/2),0,np.cos(ang/2)])
    x,y,z,w=np.moveaxis(T['q'],-1,0); T['q']=np.stack([h[3]*x+h[1]*z,h[3]*y+h[1]*w,h[3]*z-h[1]*x,h[3]*w-h[1]*y],-1)      # (0,hy,0,hw) * q
def res(T,fps):
    n=len(T['p']); t=np.arange(0,n-1+1e-6,120/fps); i0=np.floor(t).astype(int).clip(0,n-1); i1=(i0+1).clip(0,n-1); f=(t-i0)[:,None]; o={}
    o['p']=T['p'][i0]*(1-f)+T['p'][i1]*f; f=f[...,None]
    for k in 'qd': v=T[k][i0]*(1-f)+T[k][i1]*f; o[k]=v/np.linalg.norm(v,axis=2,keepdims=True)
    return o
def loop(T,blend):
    """cross-fade the tail into the lead-in so the clip repeats without a jump; the first `blend` frames are lead-in"""
    n=len(T['p']); v=(T['p'][-1]-T['p'][blend-1]); L=n-blend; vel=v/L*120; w=np.linspace(0,1,blend); w=w*w*(3-2*w); o={}
    base=np.outer(np.arange(n),v/L*np.array([1,0,1])); p=T['p']-base
    def mix(x,nrm=False):
        y=x[blend:].copy(); ww=w.reshape(-1,*([1]*(x.ndim-1))); a=y[-blend:]; b=x[:blend]
        if nrm and x.shape[-1]==4: b=b*np.sign((a*b).sum(-1,keepdims=True))
        y[-blend:]=a*(1-ww)+b*ww; return y/np.linalg.norm(y,axis=-1,keepdims=True) if nrm else y
    o['p']=mix(p); o['p']-=o['p'].mean(0)*np.array([1,0,1]); o['q']=mix(T['q'],True); o['d']=mix(T['d'],True); return o,float(np.hypot(vel[0],vel[2]))
def best(m,a0,a1,l0,l1,step=6):
    b=load(m); i=b.i; ids=[i[n] for n in ('LeftLeg','RightLeg','LeftFoot','RightFoot','LeftForeArm','RightForeArm','LeftHand','RightHand','Head')]; X=b.P[:,ids]-b.P[:,[i['Hips']]]; V=np.gradient(X,axis=0)*12; X=np.concatenate([X,V],2).reshape(len(X),-1); r=(9e9,)
    for a in range(a0,a1,step):
        for l in range(l0,l1,step):
            if a+l<b.F: e=((X[a]-X[a+l])**2).sum(); r=min(r,(e,a,a+l))
    return r
def facing(T,f): v=qr(T['q'][f:f+1,0],np.array([0,0,1.]))[0]; return np.arctan2(v[0],v[2])
clips={}
def kick(name,m,a,z,fps):
    T=take(m,a,z); r=T['raw']; i=T['i']; toe=(r[:,i['RightToeBase']]+r[:,i['RightFoot']])/2; v=np.gradient(toe,axis=0)*120; sp=np.linalg.norm(v[:,[0,2]],axis=1); c=int(np.argmax(np.where(toe[:,1]<.32,sp,0))); hd=v[c]; ang=np.arctan2(hd[0],hd[2])
    # where our own foot is at contact
    p,q,d=T['p'][c],T['q'][c],T['d'][c]; hip=p+qr(q[None,0],HIP*np.array([-1,1,1]))[0]; an=hip+d[6]*LEN['th']+d[7]*LEN['sh']; ft=an+d[9]*.09; f=U(np.array([hd[0],0,hd[2]])); ball=ft+f*.13; ball[1]=0
    yaw(T,-ang,ball); o=res(T,fps); clips[name]=dict(o,fps=fps,hit=round(c/120,3)); print(name,'contact frame',a+c,'speed %.1f m/s'%sp[c],'foot height %.2f'%ft[1],'start',np.round(o['p'][0],2),'end',np.round(o['p'][-1],2))
def once(name,m,a,z,fps,face=None):
    T=take(m,a,z); d=T['p'][-1]-T['p'][0]; ang=facing(T,0) if face is not None else np.arctan2(d[0],d[2]); org=T['p'][0]*np.array([1,0,1]); yaw(T,-ang,org); clips[name]=dict(res(T,fps),fps=fps); print(name,len(clips[name]['p']),'frames, travels %.2f m'%np.hypot(*(T['p'][-1]-T['p'][0])[[0,2]]),'ymax %.2f'%T['p'][:,1].max())
def cyc(name,m,a,z,bl,fps,move=False):
    T=take(m,a-bl,z); d=T['p'][-1]-T['p'][0]; ang=np.arctan2(d[0],d[2]) if move else facing(T,bl); yaw(T,-ang,T['p'][0]*np.array([1,0,1])); o,v=loop(T,bl); o=res(dict(o,**{k:np.concatenate([o[k],o[k][:1]]) for k in 'pqd'}),fps); clips[name]=dict(o,fps=fps,loop=1,v=round(v if move else 0,3)); print(name,len(o['p']),'frames loop, %.2f m/s'%v)
kick('kick','11_01',262,500,40); kick('power','10_06',306,540,40)
e,a,z=best('09_01',14,60,76,96,1); print('run match',e,a,z); cyc('run','09_01',a,z,10,40,True)
e,a,z=best('140_06',700,2300,420,640); print('ready match',e,a,z); cyc('ready','140_06',a,z,60,20)
e,a,z=best('137_28',300,900,420,640); print('stand match',e,a,z); cyc('stand','137_28',a,z,60,20)
e,a,z=best('137_28',2130,2300,300,420); print('hips match',e,a,z); cyc('hips','137_28',a,z,50,20)
once('start','127_03',150,330,30); once('flip','88_05',4,146,60); once('plane','143_36',84,470,24); once('flex','79_94',222,640,24,0); once('happy','79_69',100,480,24,0); once('mope','141_27',74,372,20); once('fall','90_16',322,520,50,0); once('jump','143_06',126,214,40,0); once('arms','143_25',372,548,30,0); once('roll','127_23',6,232,40)
hdr={}; data=[]; off=0
for n,c in clips.items():
    F=len(c['p']); M=np.concatenate([c['p']*1000,c['q'].reshape(F,12)*32000,c['d'].reshape(F,30)*32000],1); data.append(np.round(M).clip(-32767,32767).astype('<i2')); hdr[n]={k:v for k,v in dict(o=off,n=F,fps=c['fps'],hit=c.get('hit'),loop=c.get('loop'),v=c.get('v')).items() if v is not None}; off+=F
h=json.dumps(hdr,separators=(',',':')).encode(); h+=b' '*(-(len(h)+4)%4); open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','cinema','moves.bin'),'wb').write(struct.pack('<I',len(h))+h+np.concatenate(data).tobytes()); print('frames',off,'bytes',4+len(h)+off*90)
