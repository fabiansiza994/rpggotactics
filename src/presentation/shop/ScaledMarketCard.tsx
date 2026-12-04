import {memo,useLayoutEffect,useRef,type CSSProperties} from 'react';
import type {CardDefinition} from '../../game';
import {MarketCard} from './MarketCard';
import '../../styles/market-card-surfaces.css';
export const MARKET_CARD_WIDTH=360;
/** Lay out the original face at one canonical size, then scale every pixel together. */
export const ScaledMarketCard=memo(function ScaledMarketCard({card,inspect=false}:{card:CardDefinition;inspect?:boolean}){
  const ref=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    const node=ref.current;if(!node)return;
    const fit=()=>node.style.setProperty('--market-card-scale',String(node.clientWidth/MARKET_CARD_WIDTH));
    fit();const observer=new ResizeObserver(fit);observer.observe(node);return()=>observer.disconnect();
  },[]);
  return <span ref={ref} className="market-card-scale" data-inspect={inspect||undefined} style={{'--market-card-width':`${MARKET_CARD_WIDTH}px`} as CSSProperties}><span className="market-card-scale-face"><MarketCard card={card} accessible={inspect} interactive={inspect}/></span></span>;
});
