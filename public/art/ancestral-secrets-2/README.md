# Secretos Ancestrales 2.0 artwork

Original generated artwork for RPG-GO Tactics. Six panorama recompositions use the existing Secretos Ancestrales paintings as references; the ten new cards have distinct original paintings. No external stock, PixelFX downloads, new providers, or runtime dependencies were added for this set.

- `cards/*.png`: sixteen 1672×941 panoramic illustrations. Rendering is scoped to this directory and preserves the existing card frames.
- `vessel-master.png`: transparent concept/inspection painting for Vasija Devoralmas.
- `vessel-atlas.png`: 6 columns × 4 rows, 256px cells (idle, absorption/cast, destruction, stored energy).
- `spell-vfx.png`: 6 columns × 10 rows. Native 793×1983 dimensions are retained; frames use their real aspect ratio, not a forced square crop. Rows: Sombra, Esencia, Vitalidad, Furia, Retorno, Usurpación, Maldición, Vasija, Anubis, Bendición.
- `flow-vfx.png`: 6 columns × 4 rows (spectral link, soul stream, explosion, restoration).

Texture views borrow the existing shared texture cache and are disposed independently from atlas sources. All effects use the existing Pixi scene clock and bounded pools.
