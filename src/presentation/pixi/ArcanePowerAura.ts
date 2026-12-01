import {MageChargeAura} from './MageChargeAura';
import {Container} from 'pixi.js';
import {PaintedEffectPool} from '../vfx/PaintedEffectPool';
/** Two bounded illustrated layers. Shared atlas gate and existing unit clock; no emitter/ticker. */
export class ArcanePowerAura extends PaintedEffectPool {
 readonly back:Container;readonly front:Container;
 private mageAura?:MageChargeAura;
 private active=false;private clock=0;private color=0x8fdcff;
 constructor(){const back=new Container(),front=new Container();super(front,back,{center:()=>({x:0,y:0}),footprint:()=>({w:64,h:32}),quad:()=>[],depth:p=>p.y},'thunder-premium',2);this.back=back;this.front=front;back.eventMode=front.eventMode='none';}
 get requested(){return this.active;}
 sync(active:boolean,color:number,mage=false,height=160,seed=7,intensity=1){if(mage&&active&&!this.mageAura){this.mageAura=new MageChargeAura();this.back.addChild(this.mageAura.back);this.front.addChild(this.mageAura.front);}this.mageAura?.sync(active&&mage,height,seed,intensity);active=active&&!mage;this.color=color;if(active===this.active)return;this.active=active;if(active){this.beginBatch();void this.prepare();}else this.clear();}
 advance(ms:number,reduced:boolean,moving=false){this.mageAura?.advance(ms,reduced,moving);this.clock+=ms;this.reduced=reduced;if(!this.active)return;this.beginBatch();if(this.ready&&!this.snapshot.active){for(const rear of [true,false])this.sprite([12],{x:0,y:0},110,1e12,(_t,s)=>{s.texture=this.frames[rear?(reduced?4:4+Math.floor(this.clock/190)%4):10]!;s.tint=this.color;s.position.set(0,rear?-77:-4);s.width=rear?126:82;s.height=rear?185:30;s.alpha=(rear?.62:.34)*(reduced?1:.86+.14*Math.sin(this.clock/600));},rear,true);}this.tick(ms);}
 override destroy(){this.mageAura?.destroy();super.destroy();this.back.destroy({children:true});this.front.destroy({children:true});}
}
