let locks = 0;
let restore: (() => void) | undefined;
/** Nested dialogs share one lock; only the last owner restores the exact document position. */
export function lockDocumentScroll() {
  if (locks++ === 0) {
    const body = document.body, root = document.documentElement;
    const x = window.scrollX, y = window.scrollY;
    const properties = ['box-sizing','position','top','left','width','overflow','padding-right','overscroll-behavior'] as const;
    const saved = properties.map(name => [name, body.style.getPropertyValue(name), body.style.getPropertyPriority(name)] as const);
    const rootOverflow = root.style.overflow, rootOverscroll = root.style.overscrollBehavior;
    const gap = Math.max(0, window.innerWidth - root.clientWidth);
    const padding = parseFloat(getComputedStyle(body).paddingRight) || 0;
    body.style.boxSizing='border-box';body.style.position='fixed'; body.style.top=`${-y}px`; body.style.left=`${-x}px`;
    body.style.width='100%'; body.style.overflow='hidden'; body.style.overscrollBehavior='none';
    if(gap) body.style.paddingRight=`${padding+gap}px`;
    root.style.overflow='hidden'; root.style.overscrollBehavior='none';
    restore=()=>{
      for(const[name,value,priority]of saved) if(value)body.style.setProperty(name,value,priority);else body.style.removeProperty(name);
      root.style.overflow=rootOverflow;root.style.overscrollBehavior=rootOverscroll;
      const behavior=root.style.scrollBehavior;root.style.scrollBehavior='auto';window.scrollTo(x,y);root.style.scrollBehavior=behavior;
    };
  }
  let released=false;
  return()=>{if(released)return;released=true;if(--locks===0){restore?.();restore=undefined;}};
}
/** Keep edge gestures inside the top dialog while allowing its real text scrollers. */
export function containDialogScroll(dialog: HTMLElement) {
  let lastY=0;
  const canScroll=(target:EventTarget|null,delta:number)=>{
    let el=target instanceof Element?target:null;
    while(el&&el!==dialog){
      if(el instanceof HTMLElement && /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight>el.clientHeight+1 && (delta<0?el.scrollTop>0:el.scrollTop+el.clientHeight<el.scrollHeight-1))return true;
      el=el.parentElement;
    }
    return false;
  };
  const start=(e:TouchEvent)=>{lastY=e.touches[0]?.clientY??0;};
  const move=(e:TouchEvent)=>{if(e.touches.length!==1)return;const y=e.touches[0]!.clientY,delta=lastY-y;lastY=y;if(delta&&!canScroll(e.target,delta))e.preventDefault();};
  const wheel=(e:WheelEvent)=>{if(!e.ctrlKey&&e.deltaY&&!canScroll(e.target,e.deltaY))e.preventDefault();};
  dialog.addEventListener('touchstart',start,{passive:true});dialog.addEventListener('touchmove',move,{passive:false});dialog.addEventListener('wheel',wheel,{passive:false});
  return()=>{dialog.removeEventListener('touchstart',start);dialog.removeEventListener('touchmove',move);dialog.removeEventListener('wheel',wheel);};
}
