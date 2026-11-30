/** Static Pages policy. Never serve the SPA as a successful missing-module response. */
export const SPA_PATHS = ['/', '/play', '/store', '/terms', '/privacy', '/cookies', '/delivery', '/refunds', '/contact'] as const;
export const generationOf = (file: string) => /^assets\/builds\/([a-f0-9]{32})\/.+/.exec(file)?.[1] ?? null;
export const isSharedAsset = (file: string) => /^assets\/shared\/[^/]+-[\w-]{8}\.[a-z0-9]+$/i.test(file);
export const isVersionedAsset = (file: string) => generationOf(file) !== null || isSharedAsset(file) || /^assets\/[^/]+-[\w-]{8}\.(js|css|woff2?|png|webp|svg|jpg)$/.test(file);
export function cacheHeaders(files: readonly string[]): string {
  const html=['/','/index.html','/play','/play/*','/store','/terms','/privacy','/cookies','/delivery','/refunds','/contact','/404.html'];
  const current=[...new Set(files.filter(isVersionedAsset))].sort();
  const groups=[...new Set(current.map(generationOf).filter((id): id is string => id !== null))];
  if(groups.length>1) throw new Error('Only one current build may receive immutable caching.');
  const known=[...groups.map(id=>`assets/builds/${id}/*`),...(current.some(isSharedAsset)?['assets/shared/*']:[]),...current.filter(file=>generationOf(file)===null&&!isSharedAsset(file))];
  if(known.length+html.length+1>100) throw new Error('Pages _headers exceeds 100 rules; stop packaging, do not silently drop rules.');
  return '# Generated for both Cloudflare Pages domains; no environment-specific rule.\n'+
    '/assets/*\n  Cache-Control: no-store\n\n'+
    html.map(path=>`${path}\n  Cache-Control: public, max-age=0, must-revalidate\n`).join('\n')+'\n'+
    known.map(f=>`/${f}\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable\n`).join('\n');
}
export const spaRedirects = () => SPA_PATHS.flatMap(path=>path==='/'?[]:[`${path} / 200`,`${path}/ / 200`]).concat('/play/* / 200').join('\n')+'\n';
/** Top-level 404 disables Pages' implicit SPA fallback, without a Function or Worker. */
export const notFoundHtml = '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Recurso no encontrado</title><h1>404 · Recurso no encontrado</h1><p>El recurso solicitado no está disponible.</p><a href="/play">Volver al juego</a></html>\n';
