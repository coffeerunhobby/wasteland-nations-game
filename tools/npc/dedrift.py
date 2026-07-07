#!/usr/bin/env python3
"""De-drift an AI portrait clip (slow zoom/creep) using the clean black-bg subject MASK.
Model the drift as a pure ZOOM about a fixed centre: measure sqrt(area)=scale and the mask
centroid, robustly fit the zoom centre across ALL frames (least squares, so per-frame pose noise
averages out), then counter-zoom by the SMOOTHED scale about that centre. Smoothing keeps the
subtle idle animation (high-freq residual). Crop to the region valid across all frames, re-encode.

    py tools/npc/dedrift.py "assets/Ivan Karloffski/frames" out_frames --mp4 out.mp4
"""
import sys, glob, subprocess
from pathlib import Path
import numpy as np, cv2
from scipy.ndimage import gaussian_filter1d

def ffmpeg():
    import imageio_ffmpeg; return imageio_ffmpeg.get_ffmpeg_exe()

src, outdir = sys.argv[1], sys.argv[2]
mp4 = sys.argv[sys.argv.index('--mp4')+1] if '--mp4' in sys.argv else None
FPS, SIG, THR = 24, 7.0, 18
fs = sorted(glob.glob(f"{src}/f*.png"))
frames=[cv2.imread(f,cv2.IMREAD_COLOR) for f in fs]; H,W=frames[0].shape[:2]
areas=[];cxs=[];cys=[]
for f in frames:
    g=cv2.cvtColor(f,cv2.COLOR_BGR2GRAY);m=g>THR;ys,xs=np.where(m)
    areas.append(m.sum());cxs.append(xs.mean());cys.append(ys.mean())
areas=np.array(areas,float);scale=np.sqrt(areas/areas[0]);cxs=np.array(cxs);cys=np.array(cys)
s=gaussian_filter1d(scale,SIG,mode='nearest')                 # drift zoom (smooth)
# robust zoom-centre fit:  cen(i)-cen(0) = (s-1)*(cen(0)-C)  -> slope k=(cen0-C)
def centre(cen):
    k=np.sum((s-1)*(cen-cen[0]))/np.sum((s-1)**2); return cen[0]-k
Cx,Cy=centre(cxs),centre(cys)
print(f"zoom centre = ({Cx:.0f},{Cy:.0f})  scale {s[0]:.3f}->{s[-1]:.3f}")
valid=np.ones((H,W),bool);ones=np.ones((H,W),np.uint8)*255;warped=[]
for f,si in zip(frames,s):
    inv=1.0/si
    M=np.array([[inv,0,Cx-Cx*inv],[0,inv,Cy-Cy*inv]],np.float32) # scale 1/si about (Cx,Cy)
    warped.append(cv2.warpAffine(f,M,(W,H),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_CONSTANT))
    vm=cv2.warpAffine(ones,M,(W,H),flags=cv2.INTER_NEAREST,borderMode=cv2.BORDER_CONSTANT);valid&=(vm>200)
# crop to the FIGURE (union of the subject across all warped frames), then PAD generous BLACK
# margin around it - beyond the source frame if needed. The AI framing pins the boots to the very
# bottom edge (~1-3px), which a tight crop + downscale renders as a cut sole; the black pad gives
# the keyer transparent room so the boots read complete. NEVER slices the character.
fig=np.zeros((H,W),bool)
for w in warped:
    fig |= (cv2.cvtColor(w,cv2.COLOR_BGR2GRAY)>THR)
ys,xs=np.where(fig)
ML,MT,MB = 44,44,110                          # left/right, top, bottom(boots need the most room)
ox0,oy0,ox1,oy1 = xs.min()-ML, ys.min()-MT, xs.max()+ML, ys.max()+MB
outW=ox1-ox0-((ox1-ox0)%2); outH=oy1-oy0-((oy1-oy0)%2); ox1,oy1=ox0+outW,oy0+outH
print(f"figure+margin canvas {outW}x{outH} (pad L/R {ML} top {MT} bottom {MB})")
Path(outdir).mkdir(parents=True,exist_ok=True)
sx0,sy0=max(0,ox0),max(0,oy0); sx1,sy1=min(W,ox1),min(H,oy1)          # source region inside frame
for i,w in enumerate(warped):
    canvas=np.zeros((outH,outW,3),np.uint8)                           # black pad
    canvas[sy0-oy0:sy1-oy0, sx0-ox0:sx1-ox0]=w[sy0:sy1, sx0:sx1]
    cv2.imwrite(f"{outdir}/f{i:03d}.png",canvas)
a0=None;rs=[]
for w in warped:
    g=cv2.cvtColor(w,cv2.COLOR_BGR2GRAY);ar=(g>THR).sum()
    if a0 is None:a0=ar
    rs.append((ar/a0)**0.5)
print("residual area-scale first %.3f last %.3f range %.3f..%.3f  (source 1.000..1.060)"%(rs[0],rs[-1],min(rs),max(rs)))
if mp4:
    subprocess.run([ffmpeg(),"-hide_banner","-loglevel","error","-y","-framerate",str(FPS),
        "-i",f"{outdir}/f%03d.png","-c:v","libx264","-pix_fmt","yuv420p","-crf","16",mp4],check=True);print("wrote",mp4)
