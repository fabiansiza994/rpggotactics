# Encuentros Legendarios de Ranked 1.0 (candidato local)

Base: c82e2d171d9ebe4a5b3d69314de682b79a9e7ff3. No publicado.

## Admisión y compatibilidad

El emparejamiento humano conserva prioridad. Tras el plazo de IA existente, y solo con `RANKED_LEGENDARY_ENABLED=1` y capacidad `legendaryProtocol=ranked-legendary-1`, el servidor utiliza una asignación persistente por usuario. El sorteo uniforme usa 1000/10000 para jefe y selección equiprobable entre ambos. No usa la semilla del cliente ni el RNG del combate. Cancelar, renovar el ticket o reintentar conserva el sorteo. Un resultado válido WIN/LOSS consume esa asignación en el lote de liquidación; abandono, resultado inválido y error no la renuevan.

La migración aditiva local 0046 crea únicamente `tactics_ranked_ai_allocations`. No cambia0043/44/45, inventarios, perfiles ni el motor activo de Historia. La capacidad se reenvía por HTTP y WebSocket. Clientes anteriores conservan IA normal; no reciben una sala legendaria incompatible. Las salas nuevas llevan `rulesRelease=ranked-legendary-1` y un estado versionado explícito; las salas `resonance-tower-1` y motores anteriores mantienen sus rutas existentes.

## Combate

`src/game/legendary/definitions.ts` define datos y parámetros, `combat.ts` resuelve exclusivamente el turno autoritativo del jefe. Reutiliza el GameState, contexto, turnos alternados, colisiones, coste de terreno, movimiento, teleport, línea de visión, estados, mitigación, muerte y resolución del duelo existentes. No hay un segundo motor ni un comando de cliente para controlar al jefe.

El jefe tiene una representación lógica de una casilla, sin cartas, energía, mano, mazo ni cementerio. Los efectos que necesitan esas zonas se rechazan sin gastar cartas; la ausencia de mazo no provoca Deck-Out del jefe. El jugador conserva sus reglas habituales.

- Rey Ogro: Hachazo Brutal, Embestida Real anunciada, Pisotón del Rey contra varios objetivos y Furia del Rey al50%HP. Persigue mediante rutas legales, aprovecha alineación y considera invocaciones.
- Fantasma del Abismo: Lanza Abisal con alcance/visión, Grieta del Vacío fija tras un turno de respuesta, teleport limitado, Eclipse Abisal al50%HP y sombras limitadas. Se reposiciona a distancia favorable. Las sombras no atacan en el turno en que aparecen.

Los anuncios se serializan con sus casillas originales y sobreviven a reconexión/hibernación. No se recalculan desde la posición futura del jugador. Las animaciones no determinan resultados ni plazos del servidor.

## Balance inicial configurable

Referencia examinada: campeones comunes20–24HP y3PM; IA10RP, humano20RP por victoria. Valores iniciales de revisión (no calibración competitiva definitiva):

| Jefe | HP base | PM | Ataque | Especial | Alcance básico |
|---|---:|---:|---:|---:|---:|
| Rey Ogro |42|3|4|6|1|
| Fantasma |34|2|3|5|4|

Por nivel competitivo acotado0–5: +3HP/nivel y +1daño cada3niveles. Fase2 añade1PM; Fantasma amplía la grieta y habilita sombras. Cooldown de especiales3 turnos propios; máximo2 sombras, vida3 turnos propios; límite de combate45 rondas (empate). Todos estos valores están en las definiciones.

Recompensa legendaria:14RP (+40% sobre IA, inferior a20 humano); derrota0RP, abandono0RP/0XP. Se conservan límites compartidos IA:3 victorias positivas y30RP diarios, barrera de ascenso mediante victoria humana, duración/round mínimos y ledger idempotente. XP sigue la política IA existente.

## Arte y presentación

Cinco atlas originales (132 fotogramas en total), más una ilustración doble para anuncios: Ogro, Fantasma, sombra, habilidades y entradas. Procedencia y prompts en `public/art/legendary-ranked/README.md`. No se sustituyeron campeones mediante escala/color. Los efectos nuevos usan Sprite/Texture y el reloj VFX existente, con pool acotado, vistas de textura liberadas y recursos diferidos por escena. Las advertencias tácticas reutilizan tramas funcionales, además de las texturas de carga. Se conserva HP sincronizado y audio existente, sin proveedores ni dependencias adicionales.

## Release futuro y recuperación compatible

Requiere autorización separada. Orden previsto: preparar artefactos compatibles, mantenimiento/drenaje, punto nativo D1, aplicar0046 una vez, Worker compatible, Pages con los flags efectivos (incluido PayPal Live), smoke QA y habilitación controlada del flag. No ejecutar esto desde el visor QA.

Si hubiera que recuperar tras admitir un jefe: deshabilitar nuevas asignaciones legendarias y conservar un Worker y cliente capaces de continuar las salas legendarias existentes. No retroceder al Worker anterior mientras haya esas salas, no invertir0046, no restaurar D1 destructivamente ni eliminar Durable Objects. Los recursos históricos de Pages deben retenerse con el empaquetador existente.

Limitaciones: balance inicial pendiente de revisión de juego, arte pendiente de aceptación visual consolidada; responsive comprobado mediante emulación, no dispositivos físicos. Pruebas del DO usan almacenamiento/transportes locales de prueba; la prueba de dos WebSockets reales también es local. No se afirma validación productiva ni60FPS constantes.
