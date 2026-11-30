// PixelFX-derived generation, MIT Patch / Hugo Duprez. Offline only; no runtime dependency.
// Recipes extend frost-nova/ice-shatter, smoke-bomb, heal, root-snare, arcane-beam and arrow.
import {createFrame,clearFrame,painterFor,composite,hex,mix,clamp,rng,TAU,noise2,fbm} from './vendor/pixelfx/src/core/index.js';
import {encodePNG} from './vendor/pixelfx/tools/lib/png.mjs';
import {mkdirSync,writeFileSync,copyFileSync} from 'node:fs';
const OUT=new URL('../public/art/vfx/premium2/',import.meta.url);mkdirSync(OUT,{recursive:true});
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)};
const colors={mantle:['#294c78','#82cde6','#edfcff'],chain:['#172640','#7e90b5','#f1f4ff'],frost:['#225978','#77c5e0','#e7faff'],shell:['#245b83','#86cbe8','#f2fdff'],snow:['#4c87a6','#bce6f2','#ffffff'],shatter:['#246788','#9ae6f3','#ffffff'],flow:['#266684','#9edbea','#f2fcff'],smoke:['#34354b','#747489','#b7bac9'],heal:['#306c50','#9cdda9','#fff4be'],bond:['#46257b','#b17de1','#f9e8ff'],blood:['#4a184c','#ba3e71','#ffcbcf'],feral:['#255748','#8fbc91','#e4e2aa'],iron:['#5b4b39','#c39a5d','#ffedbf'],rope:['#453b30','#ab8b5c','#e1c9a2'],roots:['#344c32','#7ea45d','#c0d895']};
function puff(p,x,y,rx,ry,c,a,t,seed){
 for(let yy=Math.floor(y-ry);yy<=y+ry;yy++)for(let xx=Math.floor(x-rx);xx<=x+rx;xx++){
  const dx=(xx-x)/rx,dy=(yy-y)/ry,d=dx*dx+dy*dy;if(d>1.1)continue;
  const n=fbm(dx*4+t*.7,dy*4-t*.6,seed,3),density=clamp(1-d+n*.42);
  if(density>0)p.blend(xx,yy,mix(c,hex('#ffffff'),clamp(.06-dy*.18+n*.16)),a*density*density);
 }
}
function crystal(p,x,y,w,h,angle,C,alpha=1){
 const co=Math.cos(angle),si=Math.sin(angle),radius=Math.ceil(h+w);
 for(let yy=-radius;yy<=radius;yy++)for(let xx=-radius;xx<=radius;xx++){
  const u=xx*co+yy*si,v=-xx*si+yy*co,q=v/Math.max(1,h);
  if(q< -1||q>.25)continue;
  const width=w*(q<-.25?.55*(q+1)/.75:.55-(q+.25)*.35);
  if(Math.abs(u)>width||width<.1)continue;
  const n=fbm(u*.12+x*.02,v*.08+y*.02,681,2),facet=u<0?.3:.67;
  const vein=Math.exp(-Math.abs(u/Math.max(1,w)+Math.sin(q*8)*.1)*18)*.23;
  const light=clamp(facet-q*.17+n*.18+vein),c=light<.5?mix(C[0],C[1],light*2):mix(C[1],C[2],(light-.5)*2);
  p.blend(x+xx,y+yy,c,alpha*Math.min(1,(width-Math.abs(u)+.4)*2));
 }
}
function leaf(p,x,y,size,a,C,alpha){const co=Math.cos(a),si=Math.sin(a),pt=(u,v)=>[x+u*co-v*si,y+u*si+v*co];p.poly([pt(-size,0),pt(0,-size*.4),pt(size,0),pt(0,size*.3)],C[1],alpha);p.poly([pt(-size,0),pt(0,-size*.4),pt(size,0)],C[2],alpha);}
function tube(p,fn,r,C,a,phase){for(let j=0;j<=120;j++){const u=j/120,[x,y]=fn(u),rr=r*(.7+.3*Math.sin(u*17+phase));p.disc(x,y,rr,C[0],a);p.disc(x-rr*.2,y-rr*.25,rr*.63,C[1],a);p.disc(x-rr*.3,y-rr*.4,rr*.25,C[2],a*.7);}}
function draw(bank,p,t){
 const C=colors[bank].map(hex),grow=smooth(0,.25,t),fade=1-smooth(.6,1,t),pulse=Math.sin(Math.PI*t),phase=t*TAU;
 if(bank==='chain'){
  // Alternating face-on / edge-on forged links, with shaded tube thickness and real holes.
  // Arcane light is confined to a few glints; the recognizable silhouette is a metal chain.
  const dissolve=1-smooth(.78,1,t),cx=192,cy=0,rx=145,ry=43,thick=12;
  for(let y=-56;y<=56;y++)for(let x=32;x<=352;x++){
   const dx=(x-cx)/rx,dy=(y-cy)/ry,r=Math.hypot(dx,dy),distance=Math.abs(r-1)*ry;
   if(distance>thick)continue;
   const surface=Math.sqrt(Math.max(0,1-(distance/thick)**2)),light=clamp(.25+.46*surface-.19*dy-.12*dx+noise2(x*.5,y*.5,130)*.07);
   const metal=light<.55?mix(C[0],C[1],light/.55):mix(C[1],C[2],(light-.55)/.45);
   p.blend(x,y,metal,dissolve*Math.min(1,(thick-distance)*1.7));
   if(surface>.85&&dy<-.45&&Math.sin(phase)>.4)p.blend(x,y,hex('#c2a4ff'),.4*dissolve);
  }
  return;
 }
 if(bank==='bond'||bank==='rope'){
  if(bank==='rope'){
   tube(p,u=>[8+u*356,Math.sin(u*Math.PI)*18+Math.sin(u*22-phase)*1.2],3.4,C,fade,phase);
   for(let j=0;j<9;j++)crystal(p,358+j*.5,Math.sin(j*.35)*6,2,5,j*.3,[hex('#444b52'),hex('#a9b4b7'),hex('#ecf3ec')],fade);
  }else{
   for(let k=0;k<3;k++)for(let x=0;x<384;x++){
    const y=Math.sin(x*.018-phase*2+k*2)*13+Math.sin(x*.04+phase)*4;
    puff(p,x,y,5+k*2,3+k,C[k],.14*fade,phase+x*.02,730+k);
   }
  }
  return;
 }
 if(bank==='frost'||bank==='shatter'){
  for(let j=0;j<20;j++){
   const R=rng(28,j),a=R.range(0,TAU),r=(bank==='frost'?R.range(20,70)*grow:20+t*R.range(50,130)),y=Math.sin(a)*r*.3;
   const h=R.range(32,125)*(bank==='frost'?grow:(1-t)*1.4),x=Math.cos(a)*r;
   crystal(p,x,y,6+R.next()*12,h,a*.18,C,fade);
  }
  for(let j=0;j<13;j++){const a=j*2.4+phase,r=20+t*65;puff(p,Math.cos(a)*r,-15+Math.sin(a)*r*.22,24+t*12,14+t*7,C[1],fade*.32,phase+j,80+j);}
 }
 if(bank==='mantle'){
  // Open-front frosted cloak: shoulder collar, draped side panels and a scalloped hem.
  // The opening preserves the original champion silhouette and face.
  const opacity=smooth(0,.15,t)*(1-smooth(.78,1,t));
  for(let y=-218;y<=2;y++)for(let x=-88;x<=88;x++){
   const v=(y+218)/220,sway=Math.sin(v*5-phase)*3*v;
   const ax=Math.abs(x-sway),outer=39+v*37+Math.sin(v*7+phase)*3;
   const inner=12+v*28,hem=-3+Math.sin(x*.16+phase)*6;
   const collar=ax<44&&Math.abs(y-(-184-ax*.55))<8;
   if(!collar&&(ax<inner||ax>outer||y>hem))continue;
   const fold=.5+.5*Math.sin((ax-inner)*.29+v*2+Math.sin(phase)*.3);
   const frost=fbm(x*.085,y*.065,842,3),rim=clamp(1-Math.abs(ax-outer)/6);
   const shade=clamp(.18+fold*.46+frost*.2+rim*.33+(collar?.18:0));
   const c=shade<.55?mix(C[0],C[1],shade/.55):mix(C[1],C[2],(shade-.55)/.45);
   p.blend(x,y,c,opacity*(collar?.9:.7)*Math.min(1,(outer-ax+1)*.8));
   if(noise2(x*.7,y*.7,499)>.72&&fold>.65)p.blend(x,y,C[2],opacity*.65);
  }
  for(let j=0;j<12;j++){
   const a=j*2.4+phase,x=Math.cos(a)*72,y=-15-j*15+Math.sin(a)*7;
   crystal(p,x,y,2.5,5,a,C,opacity*.55);
  }
 }
 if(bank==='shell'){
  for(let j=0;j<9;j++){
   const a=j*Math.PI*2/9,x=Math.cos(a)*(36+grow*7),y=-55+Math.sin(a)*13;
   crystal(p,x,y,12,40+grow*RANGE(j,85),Math.cos(a)*.25,C,fade*.9);
  }
  for(let j=0;j<13;j++){const a=j*1.8+phase;puff(p,Math.cos(a)*42,-45+Math.sin(a)*27,25,38,C[1],fade*.22,phase+j,90+j);}
 }
 if(['snow','flow','smoke','heal','blood','feral','iron','roots'].includes(bank)){
  if(bank==='roots'){
   for(let j=0;j<7;j++){const a=j*TAU/7+1,sg=Math.cos(a),height=30+grow*60;
    tube(p,u=>[sg*(24+u*23)+Math.sin(u*5+a)*11,-u*height],3.5,C,fade,phase+j);
    leaf(p,sg*45,-height*.7,10,a,C,fade);}
  }else if(bank==='iron'){
   for(let j=0;j<21;j++){const R=rng(196,j),a=R.range(0,TAU),r=15+t*R.range(70,125);crystal(p,Math.cos(a)*r,-35+Math.sin(a)*r*.6,3+R.next()*5,4+R.next()*7,a+phase,C,fade);}
  }
  const count=bank==='smoke'?27:bank==='snow'?22:bank==='flow'?17:13;
  for(let j=0;j<count;j++){
   const R=rng(160,j),a=R.range(0,TAU)+phase*(bank==='flow'?1.5:.6),r=R.range(16,60)*(bank==='smoke'?.7+grow*.7:1);
   let x=Math.cos(a)*r,y=Math.sin(a)*r*.3-10-t*R.range(0,35);
   let rx=R.range(16,35)*(bank==='smoke'?1.5:1),ry=R.range(12,23);
   if(bank==='flow'){x+=Math.sin(a*2)*25;rx*=1.4;ry*=.6;}
   if(bank==='heal'){x*=.65;y=-t*110+Math.sin(a)*30;rx*=.6;ry*=1.2;}
   if(bank==='blood'){x*=.6;y-=t*65;rx*=.8;ry*=1.3;}
   if(bank==='feral'){x*=.8;y-=40*t;rx*=.7;ry*=.6;}
   puff(p,x,y,rx,ry,C[j%2+1],fade*(bank==='smoke'?.45:bank==='iron'?.16:.28)*grow,phase+j,172+j);
  }
  if(['heal','feral'].includes(bank))for(let j=0;j<14;j++){const R=rng(280,j),a=R.range(0,TAU)+phase*1.2,x=Math.cos(a)*R.range(16,55),y=-25-t*90+Math.sin(a)*25;leaf(p,x,y,R.range(4,9),a,C,fade);}
  if(bank==='snow')for(let j=0;j<16;j++){const R=rng(304,j),a=R.range(0,TAU)+phase,x=Math.cos(a)*R.range(20,60),y=-10-t*80+Math.sin(a)*35;crystal(p,x,y,3,R.range(5,10),a,C,fade);}
 }
}
const RANGE=(j,h)=>h*(.6+Math.sin(j*2)**2*.4);
const banks=Object.keys(colors);
for(const bank of banks){
 const W=['bond','rope','chain'].includes(bank)?384:256,H=['bond','rope','chain'].includes(bank)?128:320,OX=W/2,OY=H===128?64:252;
 const rgba=new Uint8ClampedArray(W*6*H*4*4),f=createFrame(W,H),p=painterFor(f);
 for(let i=0;i<24;i++){
  clearFrame(f);p.reset().place(H===128?0:OX,OY);draw(bank,p,(i+1)/25);
  const image=composite(f,new Uint8ClampedArray(W*H*4),null),sx=i%6*W,sy=Math.floor(i/6)*H;
  for(let y=0;y<H;y++)rgba.set(image.subarray(y*W*4,(y+1)*W*4),((sy+y)*W*6+sx)*4);
  if(i===8&&process.argv.includes('--samples'))writeFileSync(new URL(`${bank}-sample.png`,OUT),encodePNG(W,H,image));
 }
 writeFileSync(new URL(`${bank}.png`,OUT),encodePNG(W*6,H*4,rgba));console.log(bank,W,H,'24 frames');
}
// Six material-specific arrow wakes, preserving the recognizable wooden shaft and metal head.
{
 const W=128,H=64,pages=new Uint8ClampedArray(W*6*H*6*4),f=createFrame(W,H),p=painterFor(f);
 const ramps=[['#55402a','#a78150','#ece1c2'],['#5a281c','#ee9b41','#fff1be'],['#285e83','#90d5eb','#e9fbff'],['#354b30','#8bc66d','#dbefb4'],['#363447','#7b7487','#b8afc4'],['#715b32','#d1b76e','#fff0b7']];
 for(let kind=0;kind<6;kind++)for(let i=0;i<6;i++){
  clearFrame(f);p.reset().place(0,32);const C=ramps[kind].map(hex);
  if(kind)for(let j=0;j<9;j++){const x=15+j*9,y=Math.sin(j*1.7+i)*4;puff(p,x,y,15,kind===4?8:4,C[1],.22,i+j,500+j);}
  // Textured cedar, asymmetric feather quills and a shaded forged head.
  for(let y=-2;y<=2;y++)for(let x=27;x<105;x++)p.blend(x,y,mix(C[0],C[2],clamp(.6-y*.2+noise2(x*.3,y,2)*.15)),1);
  p.poly([[111,0],[99,-6],[102,0],[99,6]],kind===2?C[2]:hex('#e2e5df'));
  p.poly([[111,0],[99,6],[102,0]],hex('#73808b'));
  for(let j=0;j<15;j++){const x=24+j*1.2;p.line(x,-2,x-10,-8+j*.2,C[j%2+1],.95);p.line(x,2,x-10,8-j*.2,C[j%2],.9);}
  const image=composite(f,new Uint8ClampedArray(W*H*4),null);
  for(let y=0;y<H;y++)pages.set(image.subarray(y*W*4,(y+1)*W*4),((kind*H+y)*W*6+i*W)*4);
 }
 writeFileSync(new URL('arrow.png',OUT),encodePNG(W*6,H*6,pages));
}
// Three registered, shaded pieces of the existing phase-counted winter heart.
{
 const W=256,H=256,rgba=new Uint8ClampedArray(W*3*H*4),f=createFrame(W,H),p=painterFor(f),C=colors.shell.map(hex);
 for(let part=0;part<3;part++){
  clearFrame(f);p.reset().place(128,128);
  for(let y=-105;y<=105;y++)for(let x=-110;x<=110;x++){
   const u=x/85,v=-y/85,a=u*u+v*v-1;if(a*a*a-u*u*v*v*v>0)continue;
   const segment=y>10?2:x<0?0:1;if(segment!==part)continue;
   const edge=Math.abs(a*a*a-u*u*v*v*v),n=fbm(x*.05,y*.05,61,3),light=clamp(.65-u*.25-v*.15+n*.2);
   p.blend(x,y,mix(C[0],C[2],light),Math.min(1,edge*20));
  }
  const image=composite(f,new Uint8ClampedArray(W*H*4),null);
  for(let y=0;y<H;y++)rgba.set(image.subarray(y*W*4,(y+1)*W*4),(y*W*3+part*W)*4);
 }
 writeFileSync(new URL('heart.png',OUT),encodePNG(W*3,H,rgba));
}
copyFileSync(new URL('./vendor/pixelfx/LICENSE',import.meta.url),new URL('LICENSE.txt',OUT));
writeFileSync(new URL('SOURCE.md',OUT),'PixelFX-derived custom recipes, pinned source 5294518ce7c72e48b6100a744596e0acf57f2826. MIT Patch / Hugo Duprez. Generated offline by tools/generate-premium-vfx.mjs; native frame sizes retained. No gallery fonts or character assets. https://github.com/patch-gg/pixelfx\n');

const {pack}=await import('./pack-premium-vfx.mjs');pack();
