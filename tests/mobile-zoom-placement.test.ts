import {it,expect} from 'vitest';
import {zoomDockTop} from '../src/presentation/mobile/zoomPlacement';
it('leaves the preferred free gutter unchanged',()=>{expect(zoomDockTop({x:341,y:340,w:44,h:44},{x:99,y:340,w:236,h:56},844,[{x:340,y:400,w:46,h:88}])).toBe(340);});
it('keeps the short portrait panel clear of rival piles and end turn',()=>{const y=zoomDockTop({x:271,y:202,w:44,h:44},{x:29,y:202,w:236,h:56},568,[{x:10,y:180,w:250,h:44},{x:270,y:262,w:46,h:88}]);expect(y).not.toBeNull();expect(y!+56).toBeLessThanOrEqual(176);});
it('moves the landscape group above a full hand without touching the rival bank',()=>{const y=zoomDockTop({x:6,y:325,w:44,h:44},{x:6,y:247,w:100,h:72},375,[{x:59,y:264,w:78,h:104},{x:6,y:92,w:115,h:90}]);expect(y).not.toBeNull();expect(y!-78).toBeGreaterThanOrEqual(186);expect(y!-6).toBeLessThanOrEqual(260);});
it('does not invent a position when the viewport is fully occupied',()=>{expect(zoomDockTop({x:6,y:20,w:44,h:44},null,100,[{x:0,y:0,w:100,h:100}])).toBeNull();});

it('horizontal landscape slider avoids both full hand and card inspection trigger',()=>{const y=zoomDockTop({x:6,y:325,w:44,h:44},{x:56,y:325,w:236,h:44},375,[{x:59,y:264,w:78,h:104},{x:6,y:92,w:115,h:90},{x:6,y:273,w:80,h:44}]);expect(y).not.toBeNull();expect(y!+44).toBeLessThanOrEqual(260);expect(y!).toBeGreaterThanOrEqual(186);});
