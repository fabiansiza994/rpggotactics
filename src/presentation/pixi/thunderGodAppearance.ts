import type {Unit} from '../../game';
import type {CharacterAnimationLayout} from './characterAnimations';
export const THUNDER_GOD_ID='mage:thunder-god';
/** Native generated canvas preserved verbatim; fractional texture views avoid resizing the art. */
export const THUNDER_GOD_LAYOUT:CharacterAnimationLayout={
 url:'/art/animations/thunder-incarnation-v1/front.png',columns:4,cellSize:887/4,runtimeScale:1,anchorY:.975,contractScale:true,
 directionalUrls:{front:'/art/animations/thunder-incarnation-v1/front.png',back:'/art/animations/thunder-incarnation-v1/back.png',left:'/art/animations/thunder-incarnation-v1/left.png',right:'/art/animations/thunder-incarnation-v1/right.png'},
 clips:{idle:{start:0,count:4,frameMs:360,loop:true,animatedIdle:true},walk:{start:4,count:4,frameMs:130,loop:true},run:{start:4,count:4,frameMs:90,loop:true},attack:{start:8,count:4,frameMs:110,loop:false,contactFrame:2},cast:{start:12,count:4,frameMs:140,loop:false,contactFrame:2},arrival:{start:12,count:4,frameMs:190,loop:false},hit:{start:16,count:4,frameMs:85,loop:false},guard:{start:20,count:4,frameMs:180,loop:true,loopStart:2},block:{start:20,count:4,frameMs:90,loop:false},ability:{start:24,count:4,frameMs:90,loop:false},death:{start:28,count:4,frameMs:150,loop:false,terminal:true}},
};
export const thunderGodActive=(unit:Pick<Unit,'defId'|'hp'|'statuses'>)=>unit.defId==='mage'&&unit.hp>0&&unit.statuses.some(s=>s.id==='THUNDER_INCARNATION'&&s.turnsLeft>0);
/** A dead transformed body finishes its authored death; it never leaves a live stale skin. */
export const keepThunderGodCorpse=(unit:Pick<Unit,'hp'>,transformed:boolean)=>unit.hp<=0&&transformed;
