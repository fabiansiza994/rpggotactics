import {Container,Sprite,Texture,Rectangle} from 'pixi.js';
import {loadSharedTexture} from './paintedTextures';
/** Two actor-bound painted accents; the shared unit clock owns them, never a particle emitter. */
export class IncarnationArmourSparks extends Container {
 private frames:Texture[]=[];
 private readonly bolts=[new Sprite(),new Sprite()];
 private active=false;private clock=0;private job:Promise<void>|null=null;
 constructor(private readonly bodyHeight:number){super();this.eventMode='none';this.visible=false;for(const b of this.bolts){b.eventMode='none';b.anchor.set(.5);this.addChild(b);}}
 sync(active:boolean){this.active=active;this.visible=active&&this.frames.length>0;if(active&&!this.frames.length&&!this.job){this.job=this.prepare().finally(()=>{this.job=null;});}}
 private async prepare(){try{const atlas=await loadSharedTexture('/art/vfx/thunder-premium/thunder-premium-v1-512.webp');if(this.destroyed)return;const c=atlas.width/4;this.frames=Array.from({length:4},(_,i)=>new Texture({source:atlas.source,frame:new Rectangle(i*c,c,c,c)}));this.visible=this.active;}catch{console.warn('Thunder armour accents unavailable; transformed character remains visible.');}}
 advance(ms:number,reduced:boolean){if(!this.active||!this.frames.length)return;this.clock+=ms;this.bolts.forEach((b,i)=>{const phase=(this.clock+i*600)%1900;b.texture=this.frames[reduced?0:Math.floor(this.clock/125+i)%4]!;b.position.set((i?1:-1)*this.bodyHeight*.11,-this.bodyHeight*(i?.54:.63));b.width=this.bodyHeight*.14;b.height=this.bodyHeight*.36;b.tint=i?0xc5a9ff:0xb9eaff;b.alpha=reduced?.07:phase<600?.28*Math.sin(Math.PI*phase/600):0;});}
 get snapshot(){return{active:this.active,visible:this.visible,sprites:this.bolts.length,frames:this.frames.length};}
 override destroy(){this.active=false;super.destroy({children:true});for(const f of this.frames)f.destroy(false);this.frames=[];}
}
