import {it,expect,vi,afterEach} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PackBatchOpening} from '../src/presentation/shop/PackBatchOpening';
import type {PurchasePlan} from '../src/game/store/store';
afterEach(()=>vi.unstubAllGlobals());
it('renders all 40 receipt copies separately, retains actual summary counts and never acquires on inspect/render',()=>{
  vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify({index:0,summary:true})});
  const openings=Array.from({length:10},(_,i)=>({packId:'booster_ancestral_secrets_x1',cards:Array.from({length:4},(_,j)=>({cardId:'fireball',total:i*4+j+1}))})) as NonNullable<PurchasePlan['openings']>;
  const before=JSON.stringify(openings),onInspect=vi.fn(),onDone=vi.fn();
  const html=renderToStaticMarkup(createElement(PackBatchOpening,{openings,receiptId:'copies',onInspect,onDone}));
  expect(html.match(/class="pack-summary-copy"/g)).toHaveLength(40);
  expect(html.match(/class="feature-card /g)).toHaveLength(40);
  expect(html).toContain('40 cartas obtenidas');expect(html).toContain('1 nuevas · 39 copias adicionales');
  expect(html).toContain('sobre 10, carta 4');expect(html).not.toContain('×40');expect(JSON.stringify(openings)).toBe(before);expect(onInspect).not.toHaveBeenCalled();expect(onDone).not.toHaveBeenCalled();
});
