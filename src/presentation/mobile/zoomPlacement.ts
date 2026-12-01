export interface ZoomRect {x:number;y:number;w:number;h:number}
const intersects=(a:ZoomRect,b:ZoomRect)=>a.x<b.x+b.w+4&&a.x+a.w>b.x-4&&a.y<b.y+b.h+4&&a.y+a.h>b.y-4;
/** Preserve the existing safe-area gutter; move only vertically to avoid live HUD controls. */
export function zoomDockTop(button:ZoomRect,panel:ZoomRect|null,height:number,occupied:readonly ZoomRect[]):number|null {
  for(let delta=0;delta<height;delta+=2)for(const offset of delta?[delta,-delta]:[0]){
    const y=button.y+offset,boxes=[{...button,y},...(panel?[{...panel,y:panel.y+offset}]:[])];
    if(boxes.every(r=>r.y>=6&&r.y+r.h<=height-6&&!occupied.some(o=>intersects(r,o))))return y;
  }
  return null;
}
