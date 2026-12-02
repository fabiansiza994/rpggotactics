import {it,expect,vi} from 'vitest';
import {Texture} from 'pixi.js';
vi.mock('../src/presentation/pixi/paintedTextures.ts',()=>({paintedAnimationFrame:()=>Texture.EMPTY,paintedCharacter:()=>Texture.EMPTY,wizardTexture:()=>Texture.EMPTY,paintedVerticalFrame:()=>undefined}));
import {PaintedFigure} from '../src/presentation/pixi/unitArt';
it('keeps the actual phantom sprite facing left/right across movement, hit and idle frames',()=>{
 const body=new PaintedFigure(Texture.EMPTY,'abyss_phantom');
 for(const [facing,sign] of [['W',1],['E',-1]] as const){
  body.setDirectionalFacing(facing);
  for(const motion of ['walk','run','cast','hit','idle'] as const){body.setAnimationFrame(motion,0);expect(body.scale.x).toBe(sign);}
 }
 body.setFacing('RIGHT');expect(body.scale.x).toBe(-1);
 body.setDirectionalFacing('W');body.setAnimationFrame('idle',0);expect(body.scale.x).toBe(1);
 body.destroy();
});
