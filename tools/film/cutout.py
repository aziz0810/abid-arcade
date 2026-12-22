"""Step 3: the flat cut-out used by the drawn (light) version, written to faces/f<n>.webp.
Usage: python cutout.py <folder with portraits> <numbers>   (after landmarks.py, from the same folder)"""
import cv2, numpy as np, sys, os
D=sys.argv[1].rstrip('/')+'/'; OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','faces')
for n in map(int,sys.argv[2:]):
    im=cv2.imdecode(np.fromfile(D+f'{n}.webp',np.uint8),1); seg=np.load(f'model/seg{n}.npy').astype(np.float32); lm=np.load(f'model/lm{n}.npy')
    m=((seg[1]+seg[3]+seg[5])>.5).astype(np.uint8); m[int(lm[152,1]+.02*(lm[152,1]-lm[10,1])):]=0      # stop just under the chin
    m=cv2.morphologyEx(m,cv2.MORPH_OPEN,cv2.getStructuringElement(2,(9,9))); nl,lb,st,_=cv2.connectedComponentsWithStats(m); m=(lb==lb[int(lm[1,1]),int(lm[1,0])]).astype(np.uint8)
    k=400/(np.where(m.any(1))[0].ptp()+1) if hasattr(np.ndarray,'ptp') else 400/(np.ptp(np.where(m.any(1))[0])+1)
    a=cv2.resize(im,None,fx=k,fy=k,interpolation=cv2.INTER_AREA); al=cv2.GaussianBlur(cv2.resize(cv2.erode(m,np.ones((5,5),np.uint8)).astype(np.float32),(a.shape[1],a.shape[0]),interpolation=cv2.INTER_AREA),(0,0),1.1)
    lab=cv2.cvtColor(a,cv2.COLOR_BGR2LAB).astype(np.float32); mu=lab[...,0][al>.9].mean(); lab[...,0]=np.clip((lab[...,0]-mu)*1.06+mu+(140-mu)*.4,0,255); a=cv2.cvtColor(lab.astype(np.uint8),cv2.COLOR_LAB2BGR)
    ys,xs=np.where(al>.05); o=np.dstack([a,(al*255).astype(np.uint8)])[ys.min():ys.max()+1,xs.min():xs.max()+1]; cv2.imencode('.webp',o,[cv2.IMWRITE_WEBP_QUALITY,80])[1].tofile(f'{OUT}/f{n}.webp'); print(n,o.shape)
