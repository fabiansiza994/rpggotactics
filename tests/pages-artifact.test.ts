import {describe,it,expect,afterEach} from 'vitest';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat,cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {preparePagesArtifact} from '../build/preparePagesArtifact';
import {cacheHeaders,spaRedirects,notFoundHtml,SPA_PATHS} from '../build/pagesPolicy';
const dirs:string[]=[];
afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});});
async function fixture(){const root=await mkdtemp(join(tmpdir(),'pages-artifact-'));dirs.push(root);for(const name of ['a','b'])await mkdir(join(root,name,'assets'),{recursive:true});return root;}
async function release(root:string,name:string,hash:string){await writeFile(join(root,name,'index.html'),`<script type="module" src="/assets/entry-${hash}.js"></script>`);await writeFile(join(root,name,'assets',`entry-${hash}.js`),`export const enter=()=>import('./PvpScreen-${hash}.js');`);await writeFile(join(root,name,'assets',`PvpScreen-${hash}.js`),`export const version='${name}';`);}
describe('safe Pages artifact and rollback',()=>{
 it('retains historical lazy chunks without copying historical HTML or configuration',async()=>{const r=await fixture();await release(r,'a','AAAAAAAA');await release(r,'b','BBBBBBBB');await writeFile(join(r,'a','_worker.js'),'DO NOT COPY');const m=await preparePagesArtifact(join(r,'b'),[join(r,'a')],join(r,'forward'));expect(await readFile(join(r,'forward','index.html'),'utf8')).toContain('BBBBBBBB');expect(await readFile(join(r,'forward','assets','PvpScreen-AAAAAAAA.js'),'utf8')).toContain("'a'");expect(m.retained).toEqual(['assets/PvpScreen-AAAAAAAA.js','assets/entry-AAAAAAAA.js']);await expect(stat(join(r,'forward','_worker.js'))).rejects.toThrow();expect(await readFile(join(r,'forward','404.html'),'utf8')).toBe(notFoundHtml);});
 it('builds rollback with the OLD index and BOTH generations, preserving already-open newer tabs',async()=>{const r=await fixture();await release(r,'a','AAAAAAAA');await release(r,'b','BBBBBBBB');await preparePagesArtifact(join(r,'a'),[join(r,'b')],join(r,'rollback'));expect(await readFile(join(r,'rollback','index.html'),'utf8')).toContain('AAAAAAAA');expect(await readFile(join(r,'rollback','assets','PvpScreen-BBBBBBBB.js'),'utf8')).toContain("'b'");const headers=await readFile(join(r,'rollback','_headers'),'utf8');expect(headers).toContain('/assets/*\n  Cache-Control: no-store');expect(headers).toContain('/assets/PvpScreen-AAAAAAAA.js\n  ! Cache-Control');expect(headers).not.toContain('/assets/PvpScreen-BBBBBBBB.js\n');});
 it('fails closed on same hashed URL with different bytes and preserves both inputs',async()=>{const r=await fixture();await release(r,'a','AAAAAAAA');await release(r,'b','AAAAAAAA');await expect(preparePagesArtifact(join(r,'b'),[join(r,'a')],join(r,'out'))).rejects.toThrow('collision');await expect(stat(join(r,'out'))).rejects.toThrow();expect(await readFile(join(r,'a','assets','PvpScreen-AAAAAAAA.js'),'utf8')).toContain("'a'");});
 it('fails if a current or retained compiled import is missing',async()=>{const r=await fixture();await release(r,'a','AAAAAAAA');await release(r,'b','BBBBBBBB');await rm(join(r,'a','assets','PvpScreen-AAAAAAAA.js'));await expect(preparePagesArtifact(join(r,'b'),[join(r,'a')],join(r,'out'))).rejects.toThrow('Missing compiled dependency');});
 it('refuses to overwrite or package into source trees',async()=>{const r=await fixture();await release(r,'a','AAAAAAAA');await expect(preparePagesArtifact(join(r,'a'),[],join(r,'a','nested'))).rejects.toThrow('separate');await expect(preparePagesArtifact(join(r,'a'),[],join(r,'b'))).rejects.toThrow('already exists');});
 it('keeps every supported SPA route explicit without a catch-all rewrite for assets',()=>{const redirects=spaRedirects();for(const route of SPA_PATHS.filter(p=>p!=='/'))expect(redirects).toContain(`${route} / 200`);expect(redirects).toContain('/play/* / 200');expect(redirects).not.toContain('/assets/');expect(redirects).not.toContain('\n/* ');expect(notFoundHtml).not.toContain('<script');});
 it('blocks a header rule overflow instead of silently losing defensive rules',()=>{expect(()=>cacheHeaders(Array.from({length:100},(_,i)=>`assets/chunk${i}-ABCDEFGH.js`))).toThrow('100 rules');});
 it('rejects immutable declarations for nonexistent chunks in a source artifact',async()=>{const r=await fixture();await release(r,'a','AAAAAAAA');await writeFile(join(r,'a','_headers'),'/assets/phantom-BBBBBBBB.js\n  Cache-Control: public, max-age=31536000, immutable\n');await expect(preparePagesArtifact(join(r,'a'),[],join(r,'out'))).rejects.toThrow('nonexistent immutable asset');await expect(stat(join(r,'out'))).rejects.toThrow();});

});

const buildA = 'a'.repeat(32), buildB = 'b'.repeat(32);
async function grouped(root: string, name: string, id: string) {
 const dir=join(root,name),prefix=`assets/builds/${id}`;
 await mkdir(join(dir,prefix),{recursive:true});
 await writeFile(join(dir,'index.html'),`<script type="module" src="/${prefix}/entry-ABCDEFGH.js"></script>`);
 await writeFile(join(dir,prefix,'entry-ABCDEFGH.js'),"export const enter=()=>import('./lazy-ABCDEFGH.js');");
 await writeFile(join(dir,prefix,'lazy-ABCDEFGH.js'),`export const version='${name}';`);
 return dir;
}
describe('build-scoped scalable Pages delivery',()=>{
 it('uses 13 rules for 2 or 2000 chunks, while keeping the legacy overflow guard',()=>{
  for(const n of [2,2000]) {
   const h=cacheHeaders(Array.from({length:n},(_,i)=>`assets/builds/${buildA}/chunk-${i}.js`));
   expect(h.split('\n').filter(l=>l.startsWith('/'))).toHaveLength(13);
   expect(h).toContain(`/assets/builds/${buildA}/*\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable`);
  }
  expect(()=>cacheHeaders([`assets/builds/${buildA}/a.js`,`assets/builds/${buildB}/b.js`])).toThrow('one current');
 });
 it('retains legacy URLs and every previous packaged generation, without promotion to immutable',async()=>{
  const r=await fixture();await release(r,'a','AAAAAAAA');const b=await grouped(r,'b',buildA);
  const first=await preparePagesArtifact(b,[join(r,'a')],join(r,'first'));
  const next=await grouped(r,'c',buildB);const m=await preparePagesArtifact(next,[join(r,'first')],join(r,'next'));
  expect(m.generations.map(g=>g.id)).toEqual([buildA,buildB,'legacy']);
  for(const a of first.assets) expect(await readFile(join(r,'next',a.file))).toEqual(await readFile(join(r,'first',a.file)));
  const h=await readFile(join(r,'next','_headers'),'utf8');expect(h).toContain(`/assets/builds/${buildB}/*`);expect(h).not.toContain(`/assets/builds/${buildA}/*`);expect(h).not.toContain('/assets/entry-AAAAAAAA.js');
  // A rollback can use the previous complete artifact, not only a raw dist.
  const rollback=await preparePagesArtifact(join(r,'first'),[join(r,'next')],join(r,'rollback'));
  expect(rollback.current.id).toBe(buildA);expect(rollback.generations).toHaveLength(3);
  expect(await readFile(join(r,'rollback','index.html'),'utf8')).toContain(buildA);
 });
 it('validates nested CSS, fonts, models and static/dynamic imports',async()=>{
  const r=await fixture(),a=await grouped(r,'a',buildA),prefix=`assets/builds/${buildA}`;
  await writeFile(join(a,prefix,'style.css'),'@font-face{src:url(./font.woff2)} .x{background:url(./texture.webp)}');
  for(const f of ['font.woff2','texture.webp','model.glb','sound.ogg']) await writeFile(join(a,prefix,f),'asset');
  await writeFile(join(a,prefix,'lazy-ABCDEFGH.js'),"import './style.css'; export const model=new URL('./model.glb',import.meta.url);");
  await expect(preparePagesArtifact(a,[],join(r,'ok'))).resolves.toMatchObject({schemaVersion:2});
  await rm(join(a,prefix,'font.woff2'));await expect(preparePagesArtifact(a,[],join(r,'missing'))).rejects.toThrow('Missing compiled dependency');
 });
 it('rejects same build identity with a different file set, including disjoint additions',async()=>{
  const r=await fixture(),a=await grouped(r,'a',buildA);await cp(a,join(r,'other'),{recursive:true});
  await writeFile(join(r,'other',`assets/builds/${buildA}/extra.js`),'extra');
  await expect(preparePagesArtifact(a,[join(r,'other')],join(r,'out'))).rejects.toThrow('generation collision');
 });
 it('rejects archive tampering and assets without declared coverage',async()=>{
  const r=await fixture(),a=await grouped(r,'a',buildA);await preparePagesArtifact(a,[],join(r,'packed'));
  await writeFile(join(r,'packed',`assets/builds/${buildA}/lazy-ABCDEFGH.js`),'tampered');
  await expect(preparePagesArtifact(a,[join(r,'packed')],join(r,'out'))).rejects.toThrow('integrity mismatch');
  await writeFile(join(a,'assets','loose.js'),'unsafe');await expect(preparePagesArtifact(a,[],join(r,'loose'))).rejects.toThrow('coverage');
 });
 it('stops at the retention cap without deleting or silently reducing compatibility',async()=>{
  const r=await fixture(),previous:string[]=[];
  for(let i=0;i<33;i++) previous.push(await grouped(r,`g${i}`,i.toString(16).padStart(32,'0')));
  await expect(preparePagesArtifact(previous[0]!,previous.slice(1),join(r,'out'))).rejects.toThrow('Retention capacity');
  expect(await readFile(join(previous[32]!,'index.html'),'utf8')).toContain('00000000000000000000000000000020');
  await expect(stat(join(r,'out'))).rejects.toThrow();
 });
});

it('shares content-addressed media and CSS across generations without duplicate artifact entries',async()=>{
 const r=await fixture(),a=await grouped(r,'a',buildA),b=await grouped(r,'b',buildB);
 for(const dir of [a,b]){await mkdir(join(dir,'assets/shared'),{recursive:true});await writeFile(join(dir,'assets/shared/theme-ABCDEFGH.css'),'body{color:white}');}
 const m=await preparePagesArtifact(b,[a],join(r,'out'));
 expect(m.assets.filter(a=>a.file==='assets/shared/theme-ABCDEFGH.css')).toHaveLength(1);
 const h=await readFile(join(r,'out/_headers'),'utf8');expect(h.split('\n').filter(x=>x.startsWith('/'))).toHaveLength(14);
 expect(h).toContain('/assets/shared/*\n  ! Cache-Control');
 await writeFile(join(a,'assets/shared/theme-ABCDEFGH.css'),'different bytes');
 await expect(preparePagesArtifact(b,[a],join(r,'collision'))).rejects.toThrow('collision');
});

it('rejects a valid existing chunk from another generation and tampered current identity',async()=>{
 const r=await fixture(),a=await grouped(r,'a',buildA),b=await grouped(r,'b',buildB);
 await writeFile(join(a,`assets/builds/${buildA}/lazy-ABCDEFGH.js`),`export const late=()=>import('/assets/builds/${buildB}/lazy-ABCDEFGH.js');`);
 await expect(preparePagesArtifact(a,[b],join(r,'cross'))).rejects.toThrow('Cross-build');
 await writeFile(join(a,`assets/builds/${buildA}/lazy-ABCDEFGH.js`),'export const n=1;');
 await preparePagesArtifact(a,[],join(r,'packed'));
 const m=JSON.parse(await readFile(join(r,'packed/release-assets.json'),'utf8'));m.current.id=buildB;
 await writeFile(join(r,'packed/release-assets.json'),JSON.stringify(m));
 await expect(preparePagesArtifact(join(r,'packed'),[],join(r,'tampered'))).rejects.toThrow('identity mismatch');
});
