# Cloudflare Pages `_headers` capacity — independent task

## Hecho verificado

- `build/pagesPolicy.ts#cacheHeaders` emite una regla por cada asset versionado del build actual, con `immutable`, además de 11 rutas HTML y la regla por defecto `/assets/*` con `no-store`. Cloudflare Pages admite como máximo 100 reglas.
- `build/preparePagesArtifact.ts` conserva en la misma carpeta plana `assets/` los assets de builds archivados para los clientes antiguos. Esos assets reciben a propósito la regla por defecto `no-store`; solo el build **actual** recibe `immutable`.
- Base `383a7680`: 81 reglas de assets. Con Arcane Map Builder: 85 (chunks `MapForge` JS y CSS, el núcleo compartido `custom-map` y el selector compartido del lobby). Total 85 + 12 = **97 / 100**.

## Por qué no se cambió en esta entrega

Cualquier reducción equivalente necesita que un único patrón de Pages identifique «los assets de ESTE build» sin abarcar los archivados ni las rutas inexistentes:

- Un patrón `/assets/*` con `immutable` también afectaría a los assets archivados y a los 404 de chunks ausentes. Eso rompe la protección contra fallback en chunks y la recuperación de versiones.
- Pages solo admite comodines (*splats*) y marcadores de segmento completo, así que no puede expresar el patrón «`-<hash de 8>.js`».

## Diseño propuesto (tarea independiente)

1. **Directorio por build:** `build.assetsDir = 'assets/<buildId>'`, donde `buildId` es el hash de contenido del `index.html` del build o el commit.
2. **`cacheHeaders`:** una regla `/assets/<buildId>/*` con `immutable` en lugar de N reglas. Se mantienen la regla `/assets/*` con `no-store` y las 11 reglas HTML. Total fijo: 13 reglas, sea cual sea el número de chunks.
3. **`preparePagesArtifact`:** copiar los builds archivados con su propio subdirectorio `assets/<oldBuildId>/`. Siguen en `no-store` porque no coinciden con la regla del build actual. La comprobación de dependencias pasa a ser recursiva.
4. **Equivalencias a verificar:**
   - Assets actuales con `immutable`.
   - Archivados con `no-store`.
   - Un chunk ausente del build actual devuelve 404 con `no-store`, porque no puede existir en el directorio del build actual.
   - HTML con `must-revalidate`.
   - Un rollback restaura su propio `_headers` y su directorio.
   - Capacitor/APK con rutas relativas.
   - Actualizar `tests/pages-artifact.test.ts` y `tests/performance-pass1.test.ts`.
5. **Publicación:** la primera publicación con el nuevo formato debe incluir como archivados los builds planos anteriores (siguen en `no-store`), sin migrar sus rutas.

Mientras tanto, el guard actual (`throw` por encima de 100 reglas) sigue protegiendo la publicación: nunca se descartan reglas en silencio.
