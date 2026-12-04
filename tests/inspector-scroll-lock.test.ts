import {it,expect,vi,afterEach} from 'vitest';
import {lockDocumentScroll,containDialogScroll} from '../src/presentation/react/scroll/lockDocumentScroll';
class Style {
  [key:string]:unknown;
  position='relative';top='';left='';width='';overflow='';paddingRight='6px';overscrollBehavior='';scrollBehavior='';boxSizing='';
  key(n:string){return n.replace(/-([a-z])/g,(_,c)=>c.toUpperCase());}
  getPropertyValue(n:string){return this[this.key(n)] as string||'';}getPropertyPriority(){return '';}
  setProperty(n:string,v:string){this[this.key(n)]=v;}removeProperty(n:string){this[this.key(n)]='';}
}
class Node extends EventTarget {style=new Style();parentElement:Node|null=null;clientWidth=380;clientHeight=100;scrollHeight=300;scrollTop=0;}
afterEach(()=>vi.unstubAllGlobals());
it('nested pack and inspector locks restore exact document position and original styles only after the last close',()=>{
 const body=new Node(),root=new Node(),scrollTo=vi.fn();vi.stubGlobal('document',{body,documentElement:root});vi.stubGlobal('window',{innerWidth:393,scrollX:2,scrollY:640,scrollTo});vi.stubGlobal('getComputedStyle',(n:Node)=>n.style);
 const pack=lockDocumentScroll(),inspector=lockDocumentScroll();expect(body.style.position).toBe('fixed');expect(body.style.top).toBe('-640px');expect(body.style.paddingRight).toBe('19px');
 pack();expect(body.style.position).toBe('fixed');expect(scrollTo).not.toHaveBeenCalled();inspector();inspector();expect(body.style.position).toBe('relative');expect(body.style.top).toBe('');expect(body.style.paddingRight).toBe('6px');expect(root.style.overflow).toBe('');expect(scrollTo).toHaveBeenCalledExactlyOnceWith(2,640);
});
it('allows one-finger text scrolling, consumes outward edge gestures and removes its listeners on cleanup',()=>{
 vi.stubGlobal('Element',Node);vi.stubGlobal('HTMLElement',Node);vi.stubGlobal('getComputedStyle',(n:Node)=>({overflowY:n===text?'auto':'visible'}));const dialog=new Node(),text=new Node();text.parentElement=dialog;const off=containDialogScroll(dialog as unknown as HTMLElement);
 const event=(type:string,props:Record<string,unknown>)=>{const e=new Event(type,{cancelable:true});for(const[k,v]of Object.entries(props))Object.defineProperty(e,k,{value:v});dialog.dispatchEvent(e);return e;};
 const touch=(y:number)=>({target:text,touches:[{clientY:y}]});
 event('touchstart',touch(100));expect(event('touchmove',touch(80)).defaultPrevented).toBe(false);
 text.scrollTop=200;expect(event('touchmove',touch(60)).defaultPrevented).toBe(true);
 expect(event('touchmove',touch(80)).defaultPrevented).toBe(false);
 text.scrollTop=0;expect(event('wheel',{target:text,deltaY:-10,ctrlKey:false}).defaultPrevented).toBe(true);
 off();expect(event('wheel',{target:text,deltaY:-10,ctrlKey:false}).defaultPrevented).toBe(false);
});
