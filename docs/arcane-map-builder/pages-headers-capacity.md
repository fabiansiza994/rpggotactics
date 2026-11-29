# Cloudflare Pages Capacity 1.0 — implementación local

## Causa y solución

La entrega Map Builder usaba 97 reglas: 85 assets con caché inmutable individual y 12 rutas fijas. `cacheHeaders` conserva ese modo para artefactos legacy y recuperación; las generaciones nuevas dejan de consumir una regla por chunk.

Vite genera los módulos en `/assets/builds/<id>/…`. El identificador de 128 bits se deriva de fuentes, recursos públicos, herramientas de build, configuración, lockfile y variables `VITE_` efectivas; incluye cambios sin commit y no depende de una etiqueta Git reutilizable. El empaquetado compara los bytes y el inventario de cada generación: reutilizar un ID con otro contenido falla, nunca sobrescribe silenciosamente.

CSS y otros recursos emitidos con hash de contenido comparten `/assets/shared/<nombre>-<hash>.<ext>`. Así no se copian varias veces fuentes, imágenes u otros archivos idénticos entre generaciones nuevas. Las rutas públicas existentes de arte, audio y VFX permanecen intactas. No se fusionan chunks, cambian imports de producto, reglas de combate ni dependencias.

Reglas nuevas: **14** (12 existentes, una para la generación actual y una para los recursos compartidos). Solo se omite la regla compartida en builds que no tengan esos recursos. Crecer de 2 a 2.000 chunks no añade reglas. El límite duro de 100 continúa vigente, también al recuperar un build legacy.

## Semántica de caché

Orden: `/assets/*` con `no-store`, las 11 rutas HTML con revalidación y, después, patrones inmutables con `! Cache-Control` antes de fijar su valor. Se evita concatenar directivas contradictorias. Los módulos históricos permanecen en `no-store`; los recursos compartidos con hash son inmutables durante toda su vida. HTML, `_redirects`, `404.html`, rutas SPA explícitas y ausencia de fallback SPA para assets conservan sus protecciones.

La documentación de [Cloudflare Headers](https://developers.cloudflare.com/pages/configuration/headers/) especifica la herencia, el orden y la eliminación de cabeceras. La equivalencia **no se infiere del patrón**: `tests/pages-runtime.test.ts` usa el handler estático oficial de Pages incluido en el Wrangler existente. Comprueba 200 JavaScript con caché inmutable, archivos históricos con `no-store`, 404 con `no-store` incluso dentro del directorio inmutable y HTML revalidado. También comprueba los valores predeterminados de `nosniff` y `Referrer-Policy`. Esto valida el comportamiento local de la versión instalada; sigue siendo obligatoria la comprobación real en un futuro preview autorizado, especialmente si hay Cache Rules de zona.

## Empaquetado y compatibilidad

```sh
npm run build
node build/preparePagesArtifact.ts dist /ruta/nuevo-artefacto /ruta/ultimo-artefacto-publicado
```

Utilizar un directorio de build limpio. Un destino externo de Vite requiere `--emptyOutDir` sobre un directorio dedicado, nunca sobre fuentes. El empaquetador rechaza salidas existentes o anidadas en sus entradas.

El archivo anterior debe ser el **artefacto completo publicado**, no únicamente el `dist` limpio de esa versión. El empaquetador hereda recursivamente sus generaciones, comprueba manifiestos e imports y conserva las URLs legacy originales. `release-assets.json` v2 identifica el HTML, los archivos actuales, los retenidos y sus hashes. Un manifiesto alterado, dependencia ausente, enlace simbólico, asset sin cobertura o colisión detiene el empaquetado. La verificación de referencias reconoce imports estáticos, dinámicos, tablas de preload, HTML y CSS `url()`; las rutas construidas dinámicamente requieren el smoke de ejecución, no pueden certificarse como literales.

La primera transición conserva **todo el conjunto legacy productivo**, incluidos los chunks históricos ya retenidos. No cambia su ubicación ni vuelve inmutables los chunks archivados. Las referencias al código viejo continúan funcionando desde pestañas abiertas. Los clientes nuevos apuntan a su namespace y a recursos compartidos identificados por contenido.

Para recuperación, empaquetar el artefacto anterior como entrada actual y el nuevo completo como archivo histórico. Se restaura el HTML anterior y se conservan ambas generaciones para pestañas abiertas. Una recuperación legacy sigue usando sus 97 reglas originales; una recuperación entre generaciones nuevas usa 14. No restaurar ciegamente un deployment antiguo que no contenga recursos de pestañas nuevas.

## Retención acotada, sin reducción unilateral

El legado actual se trata como un conjunto finito fijado: sus metadatos antiguos no permiten atribuir con seguridad cada chunk a una fecha o ventana de compatibilidad. No se inventa un TTL ni se elimina nada de ese conjunto.

Límites predeterminados: **32 conjuntos de módulos (incluido el conjunto legacy) y 1 GiB de assets compilados/versionados**, sin contar dos veces un mismo recurso compartido. Los archivos públicos no versionados mantienen el comportamiento previo. El límite es una barrera de capacidad, **no un algoritmo de expulsión**: al alcanzarlo se detiene el empaquetado antes de escribir la salida. No se descarta automáticamente la generación más antigua ni se acorta la compatibilidad vigente.

Retirar generaciones requiere una decisión explícita de compatibilidad y construir un archivo histórico aprobado, conservando el conjunto legacy mientras no exista una autorización para retirarlo. Sin una ventana temporal acordada no es posible simultáneamente garantizar pestañas de antigüedad ilimitada y almacenamiento finito. La política hace visible ese límite sin convertirlo en pérdida silenciosa. Los directorios fuente y archivos publicados originales nunca se eliminan.

## Publicación futura recomendada

1. Revisar y autorizar este candidato; no está publicado ni tiene commit.
2. Comparar base efectiva, construir con los mismos flags y empaquetar contra el último artefacto completo. Preparar la recuperación con ambas generaciones.
3. Ejecutar las pruebas de entrega y publicar un preview Pages solo con autorización; comprobar caché, 404, imports tardíos y rollback real de Pages.
4. Publicar únicamente Pages mediante el procedimiento operativo autorizado. No hace falta cambiar Worker, Auth, D1 ni añadir Functions.
5. Comprobar HTML/recursos por hash, carga diferida de pestaña antigua, caché de recursos compartidos y 404 en dominio personalizado y pages.dev. Sin purgas globales ni cambios en seguridad/caché de zona implícitos.

El informe privado de esta implementación contiene métricas antes/después, pruebas realmente ejecutadas y límites de la validación local. No se han repetido suites de combate, seguridad, mapas ni concurrencia.
