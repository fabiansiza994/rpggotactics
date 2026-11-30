import {memo} from 'react';
import type {GameState,GameContent} from '../../../game';
import {arcanePower,powerEnabled} from '../../../game/domain/combat/arcane-power';
import '../../../styles/arcane-power-hud.css';
/** Compact public champion meter inside the existing pile owner label. */
export const ArcanePowerHud=memo(function ArcanePowerHud({state,content,heroId}:{state:Readonly<GameState>;content:GameContent;heroId:string}){
 const unit=state.units.find(u=>u.id===heroId);
 if(!powerEnabled(state)||!unit)return null;
 const power=arcanePower(state,content,unit);
 return <span className="arcane-power-segments" role="img" aria-label={`Potencia +${power}/5`} data-full={power===5||undefined}>{[0,1,2,3,4].map(i=><i key={i} data-lit={i<power||undefined}/>)}</span>;
});
