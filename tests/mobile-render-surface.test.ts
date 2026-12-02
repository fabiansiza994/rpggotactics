import{it,expect}from'vitest';
import{mobileRenderSurface}from'../src/presentation/pixi/mobileRenderSurface';
import{ManualCamera}from'../src/presentation/pixi/ManualCamera';
it('extends only the bottom drawing surface without changing the fitted viewport',()=>{expect(mobileRenderSurface(332,449,122.5,844,true)).toEqual({frame:{width:332,height:449},render:{width:332,height:722}});});
it('keeps desktop and short/invalid extension within the existing frame',()=>{expect(mobileRenderSurface(900,500,0,900,false).render.height).toBe(500);expect(mobileRenderSurface(332,449,300,400,true).render.height).toBe(449);});
it('retains the same camera scale and placement at every requested zoom and orientation',()=>{for(const [w,h,top,bottom]of[[332,449,122.5,844],[533,191,44,390]])for(const zoom of[1,1.54,2,2.8]){const surface=mobileRenderSurface(w!,h!,top!,bottom!,true),a=new ManualCamera(),b=new ManualCamera(),bounds={left:-500,right:500,top:-100,bottom:600};a.setZoom(zoom);b.setZoom(zoom);a.tick(1000,true);b.tick(1000,true);expect(b.frame(surface.frame.width,surface.frame.height,bounds,20)).toEqual(a.frame(w!,h!,bounds,20));expect(surface.render.height).toBeGreaterThan(h!);}});
