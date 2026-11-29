import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { cacheHeaders, spaRedirects, notFoundHtml } from '../build/pagesPolicy';
// Existing server dev dependency, not a new frontend dependency. Real Pages static asset handler.
const { unstable_generateASSETSBinding } = createRequire(new URL('../server/package.json', import.meta.url))('wrangler') as {
 unstable_generateASSETSBinding: (options:{directory:string; log:typeof console; signal:AbortSignal}) => (request:Request)=>Promise<Response>;
};
describe('official local Pages response semantics',()=>{
 it('keeps existing grouped assets immutable, historical assets no-store, missing chunks 404/no-store and HTML revalidated',async()=>{
  const root=await mkdtemp(join(tmpdir(),'pages-runtime-')),id='a'.repeat(32),path=`assets/builds/${id}`;
  const controller=new AbortController();
  try {
   await mkdir(join(root,path),{recursive:true});await writeFile(join(root,path,'entry.js'),'export const version="new";');
   await mkdir(join(root,'assets/shared'),{recursive:true});await writeFile(join(root,'assets/shared/theme-ABCDEFGH.css'),'body{color:white}');
   await writeFile(join(root,'assets','legacy-ABCDEFGH.js'),'export const version="old";');
   await writeFile(join(root,'index.html'),`<script type="module" src="/${path}/entry.js"></script>`);
   await writeFile(join(root,'404.html'),notFoundHtml);await writeFile(join(root,'_headers'),cacheHeaders([`${path}/entry.js`,'assets/shared/theme-ABCDEFGH.css']));await writeFile(join(root,'_redirects'),spaRedirects());
   const serve=await unstable_generateASSETSBinding({directory:root,log:console,signal:controller.signal});
   const fetch=(url:string)=>serve(new Request('https://example.test'+url));
   const current=await fetch('/'+path+'/entry.js');expect(current.status).toBe(200);expect(current.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');expect(current.headers.get('content-type')).toContain('javascript');
   const shared=await fetch('/assets/shared/theme-ABCDEFGH.css');expect(shared.status).toBe(200);expect(shared.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
   const old=await fetch('/assets/legacy-ABCDEFGH.js');expect(old.status).toBe(200);expect(old.headers.get('cache-control')).toBe('no-store');
   for(const missing of ['/'+path+'/missing.js','/assets/builds/unknown/missing.js','/assets/missing-old.js','/assets/shared/missing-ABCDEFGH.css']){const response=await fetch(missing);expect(response.status).toBe(404);expect(response.headers.get('cache-control')).toBe('no-store');expect(await response.text()).not.toContain('<script');}
   const html=await fetch('/play');expect(html.status).toBe(200);expect(html.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
   expect(current.headers.get('x-content-type-options')).toBe('nosniff');expect(current.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
  } finally {controller.abort();await rm(root,{recursive:true,force:true});}
 });
});
