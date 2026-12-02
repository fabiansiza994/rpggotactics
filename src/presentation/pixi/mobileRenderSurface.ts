/** Drawing-only extension: the fitted viewport and camera coordinates stay unchanged. */
export function mobileRenderSurface(width:number,height:number,top:number,bottom:number,mobile:boolean){
  const frame={width:Math.max(1,width),height:Math.max(1,height)};
  return {frame,render:{width:frame.width,height:mobile?Math.max(frame.height,Math.ceil(bottom-top)):frame.height}};
}
