import {Container,Graphics} from 'pixi.js';
/** Cosmetic timing only; never consumes the combat RNG. No face-crossing or full-height bolt. */
const noise=(seed:number)=>{const n=Math.sin(seed*12.9898+78.233)*43758.5453;return n-Math.floor(n);};
const ANCHORS=[[-.15,-.72,-.03,.07],[.15,-.70,.05,.07],[-.20,-.53,.03,.08],[.21,-.48,-.02,.07],[-.14,-.39,-.04,.08],[.16,-.31,.03,.08],[-.20,-.19,.025,.06],[.19,-.14,-.03,.055]] as const;
export function mageCurrentFrame(clock:number,seed:number,intensity=1){return ANCHORS.map((_a,i)=>{const period=520+noise(seed+i*17)*730,shift=noise(seed+i*31)*period,cycle=Math.floor((clock+shift)/period),phase=(clock+shift)%period,life=Math.min(period*.7,(110+noise(seed+cycle*13+i)*130)*intensity);return {on:phase<life,cycle,fade:phase<life?Math.sin(Math.PI*phase/life):0};});}
export class MageChargeAura {
 readonly back=new Container();readonly front=new Container();
 private readonly glow=new Graphics();private readonly currents=new Graphics();private readonly sparks=new Graphics();
 private readonly paths=ANCHORS.map(()=>Array<number>(14).fill(0));
 private intensity=1;private active=false;private painted=false;private height=160;private seed=7;private clock=0;private frame=-1;private arcs=0;
 constructor(){this.back.eventMode=this.front.eventMode='none';this.back.addChild(this.glow);this.front.addChild(this.currents,this.sparks);this.back.visible=this.front.visible=false;}
 get snapshot(){return {active:this.active,arcs:this.arcs,maxArcs:ANCHORS.length,textureAllocations:0};}
 sync(active:boolean,height:number,seed:number,intensity=1){if(this.intensity!==intensity)this.painted=false;this.intensity=intensity;if(height!==this.height||!this.painted){this.height=height;this.painted=true;this.glow.clear().ellipse(0,-height*.43,height*.18,height*.29).fill({color:0x438bd6,alpha:.026*this.intensity}).ellipse(0,-height*.43,height*.18,height*.29).stroke({color:0x62d9ff,width:height*.07,alpha:.025*this.intensity});}this.seed=seed;this.active=active;this.back.visible=this.front.visible=active;if(!active){this.currents.clear();this.sparks.clear();this.arcs=0;this.frame=-1;}}
 advance(ms:number,reduced:boolean,moving=false){if(!this.active)return;const strength=this.intensity*(moving&&this.intensity>1?1.2:1);this.clock+=Math.max(0,ms)*strength;this.back.alpha=reduced?1:.74+.26*Math.sin(this.clock/780+this.seed);this.front.visible=!reduced;if(reduced){this.currents.clear();this.sparks.clear();this.arcs=0;return;}const frame=Math.floor(this.clock/55);if(frame===this.frame)return;this.frame=frame;this.currents.clear();this.sparks.clear();this.arcs=0;const phases=mageCurrentFrame(this.clock,this.seed,strength),h=this.height;
  ANCHORS.forEach((a,i)=>{const phase=phases[i]!;if(!phase.on)return;this.arcs++;const points=this.paths[i]!,local=this.seed+i*71+phase.cycle*101;for(let k=0;k<7;k++){const t=k/6,jitter=k===0||k===6?0:(noise(local+k*19)-.5)*h*.023;points[k*2]=(a[0]+a[2]*t)*h+jitter;points[k*2+1]=(a[1]+a[3]*t)*h+(noise(local+k*29)-.5)*h*.008;}this.currents.poly(points,false).stroke({color:0x3398ff,width:3.7,alpha:phase.fade*.12*strength}).poly(points,false).stroke({color:i%3?0x62e4ff:0xbdecff,width:1.05,alpha:Math.min(1,phase.fade*.9*strength)});if(noise(local+9)>.45)this.sparks.circle(points[12]!,points[13]!,h*.005).fill({color:0xeffeff,alpha:Math.min(1,phase.fade*.9*strength)});});
 }
 destroy(){this.back.destroy({children:true});this.front.destroy({children:true});this.active=false;this.arcs=0;}
}
