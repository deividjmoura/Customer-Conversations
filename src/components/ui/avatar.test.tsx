import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Avatar } from "./avatar";

describe("Avatar", () => {
  it("renderiza iniciais determinísticas quando não há foto ou src está em branco", () => {
    const html = renderToStaticMarkup(<Avatar name="Maria Silva" src="   " />);
    expect(html).not.toContain("<img");
    expect(html).toContain("MS");
  });

  it("renderiza a imagem com política no-referrer quando há URL válida", () => {
    const html = renderToStaticMarkup(
      <Avatar name="Maria Silva" src="https://pps.whatsapp.net/v/avatar.jpg" />,
    );
    expect(html).toContain('src="https://pps.whatsapp.net/v/avatar.jpg"');
    expect(html).toContain('referrerPolicy="no-referrer"');
  });
});
