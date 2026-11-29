import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { buildIdentity } from '../build/buildIdentity';
it('namespaces dirty inputs and effective build flags deterministically, independent of unrelated runtime secrets',()=>{
 const root=mkdtempSync(join(tmpdir(),'build-identity-'));
 try {
  mkdirSync(join(root,'src'));writeFileSync(join(root,'src','main.ts'),'export const n=1;');
  const first=buildIdentity(root,{VITE_TEST:'1'});expect(first).toMatch(/^[a-f0-9]{32}$/);
  expect(buildIdentity(root,{VITE_TEST:'1',UNRELATED_SECRET:'not-an-input'})).toBe(first);
  expect(buildIdentity(root,{VITE_TEST:'2'})).not.toBe(first);
  writeFileSync(join(root,'src','main.ts'),'export const n=2;');expect(buildIdentity(root,{VITE_TEST:'1'})).not.toBe(first);
 } finally {rmSync(root,{recursive:true,force:true});}
});
