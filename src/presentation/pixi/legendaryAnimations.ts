import type { CharacterAnimationLayout } from "./characterAnimations";
const base = (file: string): CharacterAnimationLayout => ({
  url: "/art/legendary-ranked/" + file,
  columns: 6,
  cellSize: 209,
  runtimeScale: 1,
  contractScale: true,
  anchorY: 0.95,
  clips: {
    idle: { start: 0, count: 6, frameMs: 200, loop: true, animatedIdle: true },
    arrival: { start: 0, count: 6, frameMs: 180, loop: false },
    walk: { start: 6, count: 6, frameMs: 130, loop: true },
    run: { start: 6, count: 6, frameMs: 100, loop: true },
    attack: { start: 12, count: 6, frameMs: 150, loop: false, contactFrame: 4 },
    cast: { start: 18, count: 6, frameMs: 160, loop: false, contactFrame: 4 },
    ability: { start: 24, count: 6, frameMs: 160, loop: false },
    hit: { start: 30, count: 2, frameMs: 120, loop: false },
    bash: { start: 32, count: 2, frameMs: 320, loop: false },
    death: { start: 34, count: 2, frameMs: 440, loop: false, terminal: true },
  },
});
export const LEGENDARY_ANIMATIONS: Record<string, CharacterAnimationLayout> = {
  ogre_king: base("ogre-king-atlas.png"),
  abyss_phantom: base("abyss-phantom-atlas.png"),
};
LEGENDARY_ANIMATIONS.ogre_king!.clips.cast = {
  start: 24,
  count: 6,
  frameMs: 160,
  loop: false,
  contactFrame: 3,
};
LEGENDARY_ANIMATIONS.ogre_king!.clips.charge = {
  start: 18,
  count: 6,
  frameMs: 130,
  loop: true,
};

LEGENDARY_ANIMATIONS.abyss_shadow = {
  url: "/art/legendary-ranked/abyss-shadow-atlas.png",
  columns: 6,
  cellSize: 362,
  runtimeScale: 1,
  contractScale: true,
  anchorY: 0.95,
  clips: {
    idle: { start: 0, count: 6, frameMs: 180, loop: true, animatedIdle: true },
    walk: { start: 0, count: 6, frameMs: 110, loop: true },
    attack: { start: 6, count: 4, frameMs: 160, loop: false },
    hit: { start: 10, count: 1, frameMs: 150, loop: false },
    death: { start: 11, count: 1, frameMs: 600, loop: false, terminal: true },
  },
};
for (const id of ["ogre_king", "abyss_phantom"]) {
  const a = LEGENDARY_ANIMATIONS[id]!;
  LEGENDARY_ANIMATIONS[id + ":phase2"] = {
    ...a,
    clips: {
      ...a.clips,
      idle: {
        start: 32,
        count: 2,
        frameMs: 600,
        loop: true,
        animatedIdle: true,
      },
    },
  };
}

/** Independently authored side views; north/south keep their existing artwork. */
export const OGRE_SIDE_ATLASES={left:'/art/legendary-ranked/ogre-king-left-v2.png',right:'/art/legendary-ranked/ogre-king-right-v2.png'} as const;
for(const id of ['ogre_king','ogre_king:phase2']){
 const layout=LEGENDARY_ANIMATIONS[id]!;
 layout.directionalUrls={front:layout.url,back:layout.url,left:layout.url,right:layout.url};
 // Safe source offset for the original atlas. The loader supplies the authored preparation row.
 layout.clips.guard={start:18,count:6,frameMs:180,loop:true,loopStart:4};
}
export function ogreSideClip(motion:import('./CharacterAnimator').CharacterMotion,phase2=false):number[]{
 if(motion==='guard')return [36,37,38,39,40,41];
 if(motion==='attack')return [42,43,44,15,16,17];
 if(motion==='cast')return [45,46,47,27,28,29];
 const clip=LEGENDARY_ANIMATIONS[phase2?'ogre_king:phase2':'ogre_king']!.clips[motion];
 return clip?Array.from({length:clip.count},(_,i)=>clip.start+i):[];
}

// The phantom atlas is authored facing left; use screen-facing mirroring in both phases.
for(const id of ["abyss_phantom","abyss_phantom:phase2"]){const a=LEGENDARY_ANIMATIONS[id]!;a.directionalUrls={front:a.url,back:a.url,left:a.url,right:a.url};}
export function phantomFacingScale(view:string):1|-1{return view==="left"?1:-1;}

// Bosses remain planted at rest: no idle flipbook breathing or floating.
for(const id of ["ogre_king","ogre_king:phase2","abyss_phantom","abyss_phantom:phase2"]){const idle=LEGENDARY_ANIMATIONS[id]!.clips.idle!;LEGENDARY_ANIMATIONS[id]!.clips.idle={...idle,count:1,animatedIdle:true};}

export function phantomScreenFacing(dx:number,current:"W"|"E"):"W"|"E" {return Math.abs(dx)<0.001?current:dx<0?"W":"E";}
