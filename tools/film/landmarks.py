"""Step 1 of the 3D heads: find the face landmarks and the hair/skin areas of each portrait. Runs on this machine only.
Usage: python landmarks.py <folder with portraits> [numbers]   (needs model/face_landmarker.task and model/selfie_multiclass.tflite, see cinema/README.md)"""
import numpy as np, json, cv2, sys, os
import mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision
D=sys.argv[1].rstrip('/')+'/'          # folder with the portraits 1.webp to 4.webp (kept out of the repository)
os.makedirs('model',exist_ok=True)
WHO=[int(x) for x in sys.argv[2:]] or [1,2,3,4]          # which portraits to (re)build
o=vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path='model/face_landmarker.task'),output_facial_transformation_matrixes=True,output_face_blendshapes=True,num_faces=1)
L=vision.FaceLandmarker.create_from_options(o)
so=vision.ImageSegmenterOptions(base_options=mpt.BaseOptions(model_asset_path='model/selfie_multiclass.tflite'),output_category_mask=True,output_confidence_masks=True)
SG=vision.ImageSegmenter.create_from_options(so)
for n in WHO:
    im=cv2.imdecode(np.fromfile(D+f'{n}.webp',np.uint8),1); rgb=cv2.cvtColor(im,cv2.COLOR_BGR2RGB); h,w=rgb.shape[:2]
    r=L.detect(mp.Image(image_format=mp.ImageFormat.SRGB,data=rgb)); p=np.array([[q.x*w,q.y*h,q.z*w] for q in r.face_landmarks[0]]); np.save(f'model/lm{n}.npy',p)
    M=np.array(r.facial_transformation_matrixes[0]); R=M[:3,:3]/np.linalg.norm(M[:3,0]); yaw=np.degrees(np.arctan2(R[0,2],R[2,2])); pitch=np.degrees(np.arcsin(-R[1,2])); roll=np.degrees(np.arctan2(R[1,0],R[1,1]))
    s=SG.segment(mp.Image(image_format=mp.ImageFormat.SRGB,data=rgb)); c=np.stack([np.squeeze(m.numpy_view()) for m in s.confidence_masks]); np.save(f'model/seg{n}.npy',c.astype(np.float16))
    print(n,(w,h),'yaw %.1f pitch %.1f roll %.1f'%(yaw,pitch,roll),'face box',p[:,0].min().round(),p[:,1].min().round(),p[:,0].max().round(),p[:,1].max().round(),'z',p[:,2].min().round(1),p[:,2].max().round(1),c.shape)
