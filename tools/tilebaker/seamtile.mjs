import fs from 'fs';
const DIR=process.argv[2], W=128,H=64,T=66,D=14;
const b=fs.readFileSync(`${DIR}/dirt.rgba`);
const M=new Uint8Array(W*H); for(let i=0;i<W*H;i++)M[i]=b[i*4+3];
const margin=(x,y)=>T-(Math.abs(x-63.5)+2*Math.abs(y-31.5));
const inD=(x,y)=> x>=0&&y>=0&&x<W&&y<H && M[y*W+x]>0;
const o=Buffer.from(b);
// lattice partners: u=(64,32) pairs TL<->BR ; v=(-64,32) pairs TR<->BL
for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const i=y*W+x; if(!M[i])continue;
  // pick partner by quadrant (which edge this pixel is near)
  let px,py;
  if(x<63.5 && y<31.5){px=x+64;py=y+32;}        // NW -> +u (BR)
  else if(x>=63.5 && y<31.5){px=x-64;py=y+32;}  // NE -> +v (BL)
  else if(x>=63.5 && y>=31.5){px=x-64;py=y-32;} // SE -> -u (TL)
  else {px=x+64;py=y-32;}                        // SW -> -v (TR)
  if(!inD(px,py)) continue;
  const j=py*W+px;
  const w=Math.max(0,Math.min(1,1-margin(x,y)/D))*0.5; // blend up to 50% at the very edge
  for(let k=0;k<3;k++) o[i*4+k]=Math.round(b[i*4+k]*(1-w)+b[j*4+k]*w);
}
fs.writeFileSync(`${DIR}/dirt-seamless.rgba`,o);
// magenta 9-tile test
const CW=384,CH=200,cv=Buffer.alloc(CW*CH*4);
for(let i=0;i<CW*CH;i++){cv[i*4]=255;cv[i*4+2]=255;cv[i*4+3]=255;}
const pos=[[0,64],[64,32],[64,96],[128,0],[128,64],[128,128],[192,32],[192,96],[256,64]];
for(const[sx,sy]of pos)for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;if(o[i*4+3]===0)continue;const cx=sx+x,cy=sy+y;if(cx<0||cy<0||cx>=CW||cy>=CH)continue;const jj=(cy*CW+cx)*4;cv[jj]=o[i*4];cv[jj+1]=o[i*4+1];cv[jj+2]=o[i*4+2];cv[jj+3]=255;}
fs.writeFileSync(`${DIR}/dirt-tess.rgba`,cv);
console.log("seamless base + tess written");
