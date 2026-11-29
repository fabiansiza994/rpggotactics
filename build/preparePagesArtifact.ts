import { cp, readdir, readFile, writeFile, lstat, rm, mkdir } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute, sep, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { cacheHeaders, spaRedirects, notFoundHtml, isVersionedAsset, generationOf, isSharedAsset } from './pagesPolicy.ts';
const hash = (body: Uint8Array) => createHash('sha256').update(body).digest('hex');
const inside = (parent: string, child: string) => { const rel = relative(parent, child); return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel)); };
// A capacity gate, never an eviction policy. Existing compatibility is not shortened at this cap.
export const RETENTION_LIMITS = { generations: 32, assetBytes: 1024 ** 3 } as const;

/** Recursive inventory: include every compiled resource type, but never follow external links. */
export async function assetFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (name: string) => {
    let st;
    try { st = await lstat(join(root, name)); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && name === 'assets') return; throw error; }
    if (st.isSymbolicLink()) throw new Error('Asset symlink is not allowed: ' + name);
    if (st.isDirectory()) for (const child of (await readdir(join(root, name))).sort()) await walk(`${name}/${child}`);
    else if (st.isFile()) files.push(name);
  };
  await walk('assets');
  return files.sort();
}

/** Check literal emitted imports, preload tables, CSS url(), and HTML resource references. */
export async function validateReferences(root: string, files: readonly string[]) {
  for (const file of ['index.html', ...files.filter(f => /\.(?:js|css|html)$/.test(f))]) {
    const text = await readFile(join(root, file), 'utf8');
    const refs = [...text.matchAll(/["'`]((?:\/?assets\/|\.{1,2}\/|\/)[^"'`\s<>]+)["'`]/g)].map(m => m[1]!);
    if (file.endsWith('.css')) refs.push(...[...text.matchAll(/url\(\s*["']?([^\s)'";]+)["']?\s*\)/g)].map(m => m[1]!));
    for (const value of refs) {
      if (value.includes('${')) continue; // Runtime templates are not literal dependencies.
      const ref = value.split(/[?#]/)[0]!;
      if (!/\.(?:js|css|woff2?|ttf|otf|png|webp|svg|jpe?g|gif|avif|ico|mp3|m4a|ogg|wav|mp4|webm|glb|gltf|bin|ktx2?|json)$/.test(ref) || /^(?:data:|https?:|\/\/)/.test(ref)) continue;
      const name = ref.startsWith('/') ? posix.normalize(ref.slice(1)) : ref.startsWith('assets/') ? posix.normalize(ref) : posix.join(posix.dirname(file), ref);
      if (name.startsWith('../')) throw new Error('Compiled reference escapes artifact: ' + value);
      const sourceBuild = generationOf(file), targetBuild = generationOf(name);
      if ((sourceBuild && name.startsWith('assets/') && !isSharedAsset(name) && targetBuild !== sourceBuild) || (isSharedAsset(file) && targetBuild)) throw new Error(`Cross-build compiled dependency in ${file}: ${name}`);
      try { if (!(await lstat(join(root, name))).isFile()) throw new Error('Not a file'); }
      catch { throw new Error(`Missing compiled dependency in ${file}: ${ref}`); }
    }
  }
}

interface Manifest {
  schemaVersion: 2;
  indexSha256: string;
  current: { id: string; files: string[] };
  generations: { id: string; files: string[] }[];
  archiveCount: number;
  retained: string[];
  assetBytes: number;
  assets: { file: string; sha256: string }[];
}
async function currentFiles(dir: string, inventory: string[]): Promise<string[]> {
  let manifest: Manifest | undefined;
  try { manifest = JSON.parse(await readFile(join(dir, 'release-assets.json'), 'utf8')) as Manifest; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (manifest?.schemaVersion === 2) {
    if (hash(await readFile(join(dir, 'index.html'))) !== manifest.indexSha256) throw new Error('Artifact HTML integrity mismatch');
    for (const asset of manifest.assets) {
      if (!inventory.includes(asset.file) || hash(await readFile(join(dir, asset.file))) !== asset.sha256) throw new Error('Artifact asset integrity mismatch: ' + asset.file);
    }
    if (manifest.assets.length !== inventory.length) throw new Error('Unlisted artifact assets');
    if (!manifest.current.files.length || manifest.current.files.some(f => !inventory.includes(f))) throw new Error('Invalid current build inventory');
    const ids = new Set(manifest.current.files.filter(f => !isSharedAsset(f)).map(f => generationOf(f) ?? 'legacy'));
    if (ids.size !== 1 || !ids.has(manifest.current.id)) throw new Error('Current generation identity mismatch');
    const html = await readFile(join(dir, 'index.html'), 'utf8');
    for (const entry of html.matchAll(/(?:src|href)=["']\/(assets\/[^"']+\.(?:js|css))["']/g)) if (!manifest.current.files.includes(entry[1]!)) throw new Error('HTML entry lacks current header coverage');
    return manifest.current.files;
  }
  // Legacy production artifacts already contain archived chunks. Do not promote them to immutable.
  try {
    const headers = await readFile(join(dir, '_headers'), 'utf8');
    const exact = [...headers.matchAll(/^\/(assets\/[^\n*]+)\n((?:[ \t]+[^\n]*\n?)+)/gm)].filter(m => m[2]!.includes('immutable')).map(m => m[1]!);
    if (exact.length) {
      if (exact.some(f => !inventory.includes(f))) throw new Error('Header declares nonexistent immutable asset');
      return exact;
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return inventory.filter(isVersionedAsset);
}

/** Package the current build plus the last complete published artifact, preserving all its generations. */
export async function preparePagesArtifact(currentDir: string, previousDirs: readonly string[], outputDir: string) {
  const current = resolve(currentDir), previous = previousDirs.map(p => resolve(p)), output = resolve(outputDir);
  if ([current, ...previous].some(p => inside(p, output) || inside(output, p))) throw new Error('Output must be separate from source artifacts.');
  try { await lstat(output); throw new Error('Output already exists; use a fresh directory.'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const inventory = await assetFiles(current), currentPaths = await currentFiles(current, inventory);
  const headers = cacheHeaders(currentPaths); // Still rejects >100 rules before copying anything.
  if (!currentPaths.length) throw new Error('Current asset inventory is empty');
  const generations = new Map<string, Map<string, string>>(), signatures = new Map<string, string>();
  const contents = new Map<string, { bytes: Buffer; sha256: string }>();
  const retained: string[] = [];
  for (const [index, dir] of [current, ...previous].entries()) {
    const files = index === 0 ? inventory : await assetFiles(dir);
    if (index !== 0) await currentFiles(dir, files); // Validate packaged archives too.
    const inputGroups = new Map<string, string[]>();
    for (const file of files) {
      if (!isVersionedAsset(file)) throw new Error('Asset without version/header coverage: ' + file);
      const bytes = await readFile(join(dir, file)), sha256 = hash(bytes), existing = contents.get(file);
      if (existing && existing.sha256 !== sha256) throw new Error('Hash-path collision with different bytes: ' + file);
      if (!existing) { contents.set(file, { bytes, sha256 }); if (index !== 0) retained.push(file); }
      const id = generationOf(file) ?? (isSharedAsset(file) ? 'shared' : 'legacy');
      if (!generations.has(id)) generations.set(id, new Map());
      generations.get(id)!.set(file, sha256);
      if (!inputGroups.has(id)) inputGroups.set(id, []);
      inputGroups.get(id)!.push(file + ':' + sha256);
    }
    for (const [id, entries] of inputGroups) {
      if (id === 'legacy' || id === 'shared') continue; // Finite, pinned legacy floor; never relocate its URLs.
      const signature = hash(Buffer.from(entries.sort().join('\n')));
      if (signatures.has(id) && signatures.get(id) !== signature) throw new Error('Build generation collision: ' + id);
      signatures.set(id, signature);
    }
  }
  const assetBytes = [...contents.values()].reduce((sum, f) => sum + f.bytes.length, 0);
  if ([...generations.keys()].filter(id => id !== 'shared').length > RETENTION_LIMITS.generations || assetBytes > RETENTION_LIMITS.assetBytes) throw new Error('Retention capacity reached; stop packaging, never silently evict historical assets.');
  try {
    await cp(current, output, { recursive: true });
    for (const [file, content] of contents) {
      const parent = posix.dirname(file);
      await mkdir(join(output, parent), { recursive: true });
      await writeFile(join(output, file), content.bytes);
    }
    const all = [...contents.keys()].sort();
    await validateReferences(output, all);
    await writeFile(join(output, '_headers'), headers);
    await writeFile(join(output, '_redirects'), spaRedirects());
    await writeFile(join(output, '404.html'), notFoundHtml);
    const currentIds = new Set(currentPaths.filter(f => !isSharedAsset(f)).map(f => generationOf(f) ?? 'legacy'));
    if (currentIds.size !== 1) throw new Error('Ambiguous current generation');
    const manifest: Manifest = {
      schemaVersion: 2, indexSha256: hash(await readFile(join(output, 'index.html'))),
      current: { id: [...currentIds][0]!, files: [...currentPaths].sort() },
      generations: [...generations].sort(([a], [b]) => a.localeCompare(b)).map(([id, entries]) => ({ id, files: [...entries.keys()].sort() })),
      archiveCount: previous.length, retained: retained.sort(), assetBytes,
      assets: all.map(file => ({ file, sha256: contents.get(file)!.sha256 })),
    };
    await writeFile(join(output, 'release-assets.json'), JSON.stringify(manifest, null, 2) + '\n');
    return manifest;
  } catch (error) { await rm(output, { recursive: true, force: true }); throw error; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [current, output, ...archives] = process.argv.slice(2);
  if (!current || !output) throw new Error('Usage: node build/preparePagesArtifact.ts CURRENT_DIST NEW_OUTPUT [LAST_PUBLISHED_ARTIFACT ...]');
  const manifest = await preparePagesArtifact(current, archives, output);
  console.log(JSON.stringify({ assets: manifest.assets.length, retained: manifest.retained.length, generations: manifest.generations.length, assetBytes: manifest.assetBytes, indexSha256: manifest.indexSha256 }));
}
