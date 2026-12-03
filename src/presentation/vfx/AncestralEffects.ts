import {Texture,Rectangle} from 'pixi.js';
import type {Pos} from '../../game';
import {PaintedEffectPool} from './PaintedEffectPool';
import {loadSharedTexture} from '../pixi/paintedTextures';
import {ANCESTRAL_VFX_ROWS} from './ancestralRecipe';
/** Original raster art; shared premium pool, projection, bounds, clock and GPU cleanup. */
export class AncestralEffects extends PaintedEffectPool{
 private loading:Promise<void>|null=null;private dead=false;
 get requested(){return true;}override get ready(){return !this.dead&&this.frames.length===36;}
 override async prepare(){if(this.ready||this.dead)return;if(this.loading)return this.loading;this.loading=(async()=>{const atlas=await loadSharedTexture('/art/ancestral-secrets/vfx.png');if(this.dead)return;const cell=atlas.width/6;if(!Number.isInteger(cell)||atlas.height!==cell*6)throw Error('ANCESTRAL_ATLAS_GRID_INVALID');this.frames=Array.from({length:36},(_,i)=>new Texture({source:atlas.source,frame:new Rectangle(i%6*cell,Math.floor(i/6)*cell,cell,cell)}));})().finally(()=>{this.loading=null;});return this.loading;}
 play(cardId:string,at:Pos,phase:'charge'|'resolve',duration:number){const row=ANCESTRAL_VFX_ROWS[cardId];if(row===undefined)return false;const p=this.lifted(at,.55),g=this.geometry.center(at),scale=this.geometry.footprint(at).w/96,indices=phase==='charge'?[row*6,row*6+1,row*6+2]:[row*6+2,row*6+3,row*6+4,row*6+5];
 this.sprite(indices,p,(this.reduced?85:125)*scale,duration,(t,s)=>{s.y=p.y-(this.reduced?0:8*scale*Math.sin(Math.PI*t));s.alpha=(this.reduced?.55:.92)*Math.min(1,t*8,(1-t)*5);s.zIndex=this.geometry.depth(g)+5;},false,false);return true;}
 override destroy(){this.dead=true;super.destroy();}
}
