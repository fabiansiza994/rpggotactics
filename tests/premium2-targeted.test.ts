import {it,expect} from 'vitest';
import {PREMIUM2_CARDS,premium2Fixture,PREMIUM2_CONTENT} from './fixtures/premium2.fixture';
import {pixelBatch,pixelBanks,PREMIUM2_RECIPES} from '../src/presentation/vfx/premium2Recipes';
it('admits real fixture commands and binds raster contacts only to their own public events',()=>{
 const rows=PREMIUM2_CARDS.map(id=>{const f=premium2Fixture(id),r=f.engine.dispatch(f.command);return {id,name:PREMIUM2_CONTENT.cards[id]!.name,ok:r.ok,error:r.ok?undefined:r.message,events:r.ok?r.events.map(e=>e.type):[]};});
 expect(rows.filter(r=>!r.ok)).toEqual([]);
 const f=premium2Fixture('guard_breaker'),r=f.engine.dispatch(f.command);expect(r.ok).toBe(true);if(!r.ok)return;
 const map=pixelBatch(r.events);for(const [event,recipe]of map){expect(recipe).toBe(PREMIUM2_RECIPES.guard_breaker);expect(['CARD_PLAYED','UNIT_DAMAGED']).toContain(event.type);}
 expect(pixelBanks([{type:'CARD_PLAYED',cardId:'glacial_storm'} as never])).toEqual([]);
});
