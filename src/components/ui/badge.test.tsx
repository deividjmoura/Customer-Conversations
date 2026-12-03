import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StatusPill } from "./badge";

describe("StatusPill", () => {
  it("mantém o estado explícito sem indicador verde repetitivo", () => {
    const html = renderToStaticMarkup(<StatusPill tone="success" label="Conectado" />);
    expect(html).toContain("Conectado");
    expect(html).not.toContain("h-1.5 w-1.5");
  });

  it("mantém texto de indisponibilidade e ícone contextual", () => {
    const html = renderToStaticMarkup(<StatusPill tone="neutral" label="Indisponível" />);
    expect(html).toContain("Indisponível");
    expect(html).toContain("<svg");
  });
});
