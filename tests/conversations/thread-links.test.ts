/** Links na conversa: clicáveis no que a equipe enviou, texto puro no que o cliente escreve; o anexo abre e baixa. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConversationThread, type ThreadItem } from "@/components/ui/conversation-thread";
import { splitAttachedLine } from "@/domain/sent-attachment";

const message = (patch: Partial<Extract<ThreadItem, { kind: "message" }>>): ThreadItem => ({ kind: "message", id: "m", at: "2026-12-30T12:00:00.000Z", direction: "saida", authorName: "Ana", body: "", ...patch });
const html = (item: ThreadItem) => renderToStaticMarkup(createElement(ConversationThread, { items: [item] }));

describe("links e anexo da conversa", () => {
  it("o link enviado abre em outra aba, sem levar o ponto do fim da frase", () => {
    const out = html(message({ body: "Portal: https://interos.test/portal/ab-c_1.\nObrigado" }));
    expect(out).toContain('href="https://interos.test/portal/ab-c_1"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(html(message({ body: "Portal: https://interos.test/portal/ab_\nObrigado" }))).toContain('href="https://interos.test/portal/ab_"');
  });

  it("o que o cliente escreve não vira link", () => {
    expect(html(message({ direction: "entrada", body: "veja https://golpe.test/x" }))).not.toContain("href");
  });

  it("o PDF enviado abre e baixa", () => {
    const out = html(message({ media: { kind: "document", status: "pronta", name: "boleto-1.pdf", url: "/api/x", downloadUrl: "/api/x?download=1" } }));
    expect(out).toContain('href="/api/x?download=1"');
    expect(out).toContain("boleto-1.pdf");
  });

  it("separa a linha do anexo só no fim do texto", () => {
    expect(splitAttachedLine("Olá\n\nAnexo: b.pdf")).toEqual({ text: "Olá", attached: "b.pdf" });
    expect(splitAttachedLine("Olá\n\nAnexo: b.pdf\nmais")).toEqual({ text: "Olá\n\nAnexo: b.pdf\nmais" });
  });
});
