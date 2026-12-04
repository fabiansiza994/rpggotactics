import {Texture,type Container} from 'pixi.js';
import type {Pos} from '../../game';
import type {FxGeometry} from './ElementEffects';
import {loadSharedTexture} from '../pixi/paintedTextures';
import {PaintedEffectPool} from './PaintedEffectPool';
import {catalogPremiumEnabled} from './catalogRecipes';
import {crownPose,STORM_CROWN_TIMING,type CrownPoint} from './stormCrownRecipe';
/** A pooled prop, driven by the existing scene ticker, with a shared cached texture. */
export class StormCrownEffects extends PaintedEffectPool{
 private pending:Promise<void>|null=null;private disposedCrown=false;
 private head:(()=>CrownPoint|null)|undefined;private headRatio=1.1;
 constructor(actors:Container,ground:Container,geometry:FxGeometry){super(actors,ground,geometry,'storm-crown',6);}
 get requested(){return catalogPremiumEnabled();}
 override async prepare(){if(!this.requested||this.frames.length||this.disposedCrown)return;if(this.pending)return this.pending;
  this.pending=(async()=>{try{const texture=await loadSharedTexture('/art/vfx/storm-crown/crown-painted-v2.png');if(!this.disposedCrown)this.frames=Array.from({length:16},()=>new Texture({source:texture.source,frame:texture.frame.clone()}));}catch{console.warn('Storm crown texture unavailable; retaining the original effect.');}finally{this.pending=null;}})();return this.pending;
 }
 anchor(at:Pos):CrownPoint{const current=this.head?.();if(current)return current;const c=this.geometry.center(at);return{x:c.x,y:c.y-this.headRatio*this.geometry.footprint(at).w};}
 charge(at:Pos,duration:number,head?:()=>CrownPoint|null){this.head=head;const center=this.geometry.center(at),point=head?.();this.headRatio=point?(center.y-point.y)/Math.max(1,this.geometry.footprint(at).w):1.1;this.show(at,duration+(this.reduced?60:STORM_CROWN_TIMING.travel),false);}
 contact(at:Pos){this.show(at,STORM_CROWN_TIMING.aftermath,true);}
 private show(at:Pos,duration:number,impact:boolean){const center=this.geometry.center(at);this.sprite([0],center,this.geometry.footprint(at).w*.82,duration,(t,s)=>{const p=crownPose(this.anchor(at),this.geometry.footprint(at).w,t,impact,this.reduced);s.anchor.set(.5,.90);s.position.set(p.x,p.y);s.width=p.width;s.height=p.width*(this.frames[0]!.height/this.frames[0]!.width);s.rotation=p.rotation;s.alpha=p.alpha;s.tint=impact&&t<.18?0xc7f7ff:0xffffff;s.zIndex=this.geometry.depth(this.geometry.center(at))+18;},false,false);}
 override clear(){super.clear();this.head=undefined;}
 override destroy(){this.disposedCrown=true;super.destroy();}
}
