import numpy as np, re
U=0.0564444     # CMU units -> metres
class Bvh: pass
def load(m):
    t=open(f'mocap/{m}.bvh',errors='ignore').read().replace('\r',''); head,mot=t.split('MOTION'); J=[];stack=[];cur=None
    for l in head.split('\n'):
        w=l.split()
        if not w: continue
        if w[0] in('ROOT','JOINT'): J.append(dict(n=w[1],p=stack[-1] if stack else -1,o=np.zeros(3),ch=[])); cur=len(J)-1
        elif w[0]=='End': J.append(dict(n=J[cur]['n']+'_end',p=stack[-1],o=np.zeros(3),ch=[])); cur=len(J)-1
        elif w[0]=='{': stack.append(cur)
        elif w[0]=='}': stack.pop()
        elif w[0]=='OFFSET': J[cur]['o']=np.array([float(x) for x in w[1:4]])
        elif w[0]=='CHANNELS': J[cur]['ch']=w[2:]
    L=mot.strip().split('\n'); D=np.array([[float(x) for x in l.split()] for l in L[2:] if l.strip()]); F=len(D); c=0; P=[];R=[]
    def rot(ax,a):
        a=np.radians(a); C,S=np.cos(a),np.sin(a); M=np.zeros((F,3,3)); i={'X':0,'Y':1,'Z':2}[ax]; j,k=(i+1)%3,(i+2)%3; M[:,i,i]=1; M[:,j,j]=C; M[:,k,k]=C; M[:,j,k]=-S; M[:,k,j]=S; return M
    for q in J:
        tr=np.tile(q['o'],(F,1)).astype(float); r=np.tile(np.eye(3),(F,1,1))
        for h in q['ch']:
            v=D[:,c]; c+=1
            if h.endswith('position'): tr[:,'XYZ'.index(h[0])]+=v
            else: r=r@rot(h[0],v)
        if q['p']<0: P.append(tr); R.append(r)
        else: P.append(P[q['p']]+np.einsum('fij,fj->fi',R[q['p']],tr)); R.append(R[q['p']]@r)
    b=Bvh(); b.names=[q['n'] for q in J]; b.par=[q['p'] for q in J]; b.P=np.stack(P,1)*U; b.R=np.stack(R,1); b.F=F; b.i={n:i for i,n in enumerate(b.names)}; return b
