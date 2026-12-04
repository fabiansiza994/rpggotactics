import { it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { MarketCardPreview } from "../src/presentation/shop/MarketCardPreview";
it("shows one real card and one close button without duplicated descriptions or a Back action", () => {
  const html = renderToStaticMarkup(
    createElement(MarketCardPreview, { cardId: "fireball", onClose: () => {} }),
  );
  expect(html.match(/class="feature-card /g)).toHaveLength(1);
  expect(html.match(/class="fc-text"/g)).toHaveLength(1);
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(html).toContain("Cerrar carta");
  expect(html).not.toContain("Volver");
  expect(html).not.toContain("<h3");
  expect(html).not.toContain("market-card-stats");
  expect(html).not.toContain("Cómo conseguir");
  expect(html).not.toContain("Ir a la expansión");
});
it("floats the original face and fits it within both safe viewport dimensions", () => {
  const css = readFileSync("src/styles/market-card-surfaces.css", "utf8");
  expect(css).toContain("100dvh - 88px");
  expect(css).toContain(".market-card-preview-close");
  expect(css).toContain("background:transparent");
  expect(css).toContain("touch-action:pan-y pinch-zoom");
});
