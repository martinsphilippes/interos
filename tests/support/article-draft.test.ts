import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { articleDraftFromTicket } from "@/server/support/knowledge-search";

describe("rascunho de artigo a partir do chamado", () => {
  it("leva assunto, relato, categoria e solução, sem o prefixo de reabertura", () => {
    const draft = articleDraftFromTicket({ subject: "[Reaberto] Impressora não imprime a nota", productId: "prod_1", category: "Fiscal", description: "Trava na fila de impressão.", solution: "Reinstalar o driver." });
    expect(draft).toMatchObject({ title: "Impressora não imprime a nota", productId: "prod_1", category: "Fiscal", module: "Fiscal", tags: ["fiscal"], published: false });
    expect(draft.problem).toBe("Impressora não imprime a nota. Trava na fila de impressão.");
    expect(draft.body).toContain("Reinstalar o driver.");
    expect(draft.keywords).toEqual(["fiscal", "impressora", "imprime", "nota"]);
  });

  it("chamado sem relato, categoria nem solução ainda gera um rascunho utilizável", () => {
    const draft = articleDraftFromTicket({ subject: "Dúvida", description: "  " });
    expect(draft).toMatchObject({ title: "Dúvida", problem: "Dúvida", keywords: ["duvida"], tags: [] });
    expect(draft.body).toContain("Descreva aqui o passo a passo");
  });
});

/**
 * Função exportada de arquivo "use client" vira referência no servidor: chamar dá erro só ao abrir a tela, sem aviso
 * do TypeScript nem do build. Foi o que derrubou /suporte/base-de-conhecimento?chamado=<id>.
 */
describe("tela do servidor não chama função de arquivo do navegador", () => {
  const root = path.resolve(__dirname, "../..");
  const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(root, "src", f));
  const text = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
  const isClient = (f: string) => /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*["']use client["']/.test(text.get(f)!.slice(0, 2000));
  const resolve = (from: string, spec: string) => {
    const base = spec.startsWith("@/") ? path.join(root, "src", spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
    return base ? [".tsx", ".ts", "/index.tsx", "/index.ts"].map((ext) => base + ext).find((f) => existsSync(f)) : undefined;
  };

  it("nenhuma página ou componente do servidor faz isso", () => {
    const client = new Set(files.filter(isClient));
    expect(client.size).toBeGreaterThan(100);
    const wrong: string[] = [];
    for (const file of files) {
      if (client.has(file) || !file.endsWith(".tsx")) continue;
      const source = text.get(file)!;
      for (const [, names, spec] of source.matchAll(/^import\s+\{([^}]*)\}\s+from\s+["']([^"']+)["']/gm)) {
        const target = resolve(file, spec);
        if (!target || !client.has(target)) continue;
        for (const raw of names.split(",")) {
          const name = raw.trim().split(/\s+as\s+/).at(-1)!;
          if (!name || raw.trim().startsWith("type ") || /^use[A-Z]/.test(name)) continue;
          if (new RegExp(`(?<![\\w.<])${name}\\(`).test(source)) wrong.push(`${path.relative(root, file)} chama ${name}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});
