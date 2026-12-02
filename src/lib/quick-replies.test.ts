import { describe, expect, it } from "vitest";
import {
  applyQuickReply,
  detectQuickReplyTrigger,
  filterQuickReplies,
  validateQuickReplyInput,
} from "./quick-replies";

const REPLIES = [
  { shortcut: "saudacao", content: "Olá! Tudo bem?" },
  { shortcut: "horario", content: "Atendemos das 8h às 18h." },
  { shortcut: "saudacao-formal", content: "Prezado cliente," },
];

describe("detectQuickReplyTrigger", () => {
  it("abre no início do campo", () => {
    expect(detectQuickReplyTrigger("/", 1)).toEqual({ query: "", start: 0, end: 1 });
  });

  it("abre depois de espaço ou quebra de linha", () => {
    expect(detectQuickReplyTrigger("Oi /sau", 7)).toEqual({ query: "sau", start: 3, end: 7 });
    expect(detectQuickReplyTrigger("linha\n/horario", 14)).toEqual({ query: "horario", start: 6, end: 14 });
  });

  it("não abre em URLs", () => {
    expect(detectQuickReplyTrigger("https://exemplo.com", 18)).toBeNull();
    expect(detectQuickReplyTrigger("veja http://a/b", 14)).toBeNull();
  });

  it("não abre em caminhos, frações ou texto comum", () => {
    expect(detectQuickReplyTrigger("pasta/arquivo", 13)).toBeNull();
    expect(detectQuickReplyTrigger("10/12/2026", 10)).toBeNull();
    expect(detectQuickReplyTrigger("R$ 50/caixa", 11)).toBeNull();
  });

  it("fecha quando a consulta contém espaço ou caractere inválido", () => {
    expect(detectQuickReplyTrigger("/saudacao agora", 15)).toBeNull();
    expect(detectQuickReplyTrigger("/saudação", 9)).toBeNull();
  });

  it("considera apenas o texto antes do cursor", () => {
    expect(detectQuickReplyTrigger("/saudacao depois", 9)).toEqual({ query: "saudacao", start: 0, end: 9 });
  });
});

describe("filterQuickReplies", () => {
  it("lista todos em ordem alfabética quando não há consulta", () => {
    expect(filterQuickReplies(REPLIES, "").map((item) => item.shortcut)).toEqual([
      "horario",
      "saudacao",
      "saudacao-formal",
    ]);
  });

  it("prioriza prefixo do atalho", () => {
    expect(filterQuickReplies(REPLIES, "saud").map((item) => item.shortcut)).toEqual([
      "saudacao",
      "saudacao-formal",
    ]);
  });

  it("encontra pelo conteúdo", () => {
    expect(filterQuickReplies(REPLIES, "18h").map((item) => item.shortcut)).toEqual(["horario"]);
  });

  it("respeita o limite", () => {
    expect(filterQuickReplies(REPLIES, "", 1)).toHaveLength(1);
  });
});

describe("applyQuickReply", () => {
  it("substitui apenas o gatilho e mantém o restante do texto", () => {
    const text = "Oi /sau, tudo bem?";
    const trigger = detectQuickReplyTrigger(text, 7)!;
    expect(applyQuickReply(text, trigger, "Olá! Tudo bem?")).toEqual({
      text: "Oi Olá! Tudo bem?, tudo bem?",
      caret: 17,
    });
  });

  it("nunca envia: apenas devolve o novo texto", () => {
    const result = applyQuickReply("/", { query: "", start: 0, end: 1 }, "Olá");
    expect(result.text).toBe("Olá");
    expect(result.caret).toBe(3);
  });

  it("adiciona espaço quando o texto continua com palavra", () => {
    const result = applyQuickReply("/h obrigado", { query: "h", start: 0, end: 2 }, "Olá");
    expect(result.text).toBe("Olá obrigado");
  });
});

describe("validateQuickReplyInput", () => {
  it("aceita atalhos e conteúdos válidos", () => {
    expect(validateQuickReplyInput({ shortcut: "saudacao", content: "Olá" }).ok).toBe(true);
    expect(validateQuickReplyInput({ shortcut: "pos-venda_2", content: "Olá" }).ok).toBe(true);
  });

  it("rejeita atalho vazio, inválido ou conteúdo vazio", () => {
    expect(validateQuickReplyInput({ shortcut: "", content: "Olá" }).ok).toBe(false);
    expect(validateQuickReplyInput({ shortcut: "com espaço", content: "Olá" }).ok).toBe(false);
    expect(validateQuickReplyInput({ shortcut: "ok", content: "   " }).ok).toBe(false);
  });

  it("rejeita textos acima do limite", () => {
    expect(validateQuickReplyInput({ shortcut: "ok", content: "a".repeat(2001) }).ok).toBe(false);
  });
});
