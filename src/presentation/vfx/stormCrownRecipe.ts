/** Presentation only: target head follows the existing UnitView/camera, never combat state. */
export const STORM_CROWN_TIMING={cast:620,travel:180,aftermath:3600,read:180} as const;
export const STORM_CROWN_HOLD_MS=3000;
export const STORM_CROWN_DISCHARGE_MS=3400;
/** Continuous contact for three full seconds, followed by a400ms fade; never a strobe. */
export function crownDischargeEnvelope(t:number,reduced=false){const fade=Math.max(0,Math.min(1,(STORM_CROWN_DISCHARGE_MS-t*STORM_CROWN_DISCHARGE_MS)/400));return (reduced?.3:.82+.06*Math.sin(t*Math.PI*18))*fade;}
export type CrownPoint={x:number;y:number};
export function crownPose(head:CrownPoint,tileWidth:number,t:number,impact=false,reduced=false){
 const scale=tileWidth/96,fade=impact?Math.min(1,(1-t)*6):Math.min(1,t*5);
 return{x:head.x,y:head.y-tileWidth*.18+(reduced?0:Math.sin(t*Math.PI)*-4*scale),width:tileWidth*.82,alpha:Math.max(0,fade)*(reduced?.75:1),rotation:reduced?0:Math.sin(t*Math.PI*2)*.035};
}
