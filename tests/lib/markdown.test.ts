/** Leitor de markdown (base de conhecimento do Suporte e respostas do Assistente de IA) e leitura em linhas JSON. */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { markdownText, parseInline, parseMarkdown } from "@/lib/markdown";
import { readJsonLines } from "@/lib/ndjson";
import { Markdown, type MarkdownProps } from "@/components/ui/markdown";

const html = (source: string, props: Partial<MarkdownProps> = {}) =>
  renderToStaticMarkup(createElement(Markdown, { source, ...props }))
    .replace(/ (class|target|rel|scope|aria-label|colSpan)="[^"]*"/g, "")
    .replace(/^<div>|<\/div>$/g, "");

describe("blocos", () => {
  it("títulos, parágrafos com quebra, linha divisória, citação e código", () => {
    expect(html("# Um\n#### Quatro\ntexto\nseguinte\n\n---\n> citado\n> mais\n\n```js\na < b\n\nc\n```\nfim")).toBe(
      "<h2>Um</h2><h5>Quatro</h5><p>texto<br/>seguinte</p><hr/><blockquote><p>citado<br/>mais</p></blockquote><pre>a &lt; b\n\nc</pre><p>fim</p>",
    );
  });

  it("listas: nível dentro de nível, com 2, 3 ou 4 espaços, e linha em branco no meio", () => {
    for (const pad of ["  ", "   ", "    ", "\t"]) expect(html(`1. um\n${pad}- a\n${pad}- b\n\n2. dois\n${pad}continua`)).toBe('<ol><li>um<div><ul><li>a</li><li>b</li></ul></div></li><li>dois<br/>continua</li></ol>');
    expect(html("- a\n    - b\n        - c\n- d")).toBe("<ul><li>a<div><ul><li>b<div><ul><li>c</li></ul></div></li></ul></div></li><li>d</li></ul>");
  });

  it("a numeração continua quando os detalhes vêm sem recuo", () => {
    expect(html("1. um\n- a\n2. dois\n\ntexto")).toBe('<ol><li>um</li></ol><ul><li>a</li></ul><ol start="2"><li>dois</li></ol><p>texto</p>');
  });

  it("tabela: com e sem barra nas pontas, colunas a mais ou a menos, barra escapada; sem a régua, é texto", () => {
    const table = "<div><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>x|y</td></tr><tr><td>2</td><td></td></tr></tbody></table></div>";
    expect(html("| A | B |\n|---|:-:|\n| 1 | x\\|y |\n| 2 |\nfim")).toBe(`${table}<p>fim</p>`);
    expect(html("Veja:\nA | B\n--|--\n1 | x\\|y | sobra\n2 |")).toBe(`<p>Veja:</p>${table}`);
    expect(html("| A | B |\ntexto")).toBe("<p>| A | B |<br/>texto</p>");
  });

  it("tabela larga de linhas curtas: o que falta é uma célula só, em vez de uma por coluna", () => {
    const [wide, long] = [2_000, 5_000];
    const [table] = parseMarkdown(`${"a|".repeat(wide)}\n${"-|".repeat(wide)}\n${"1|2|\n".repeat(long)}`);
    expect(table).toMatchObject({ type: "table", head: { length: wide }, rows: { length: long } });
    expect(table.type === "table" && new Set(table.rows.map((r) => r.length))).toEqual(new Set([2]));
    const drawn = renderToStaticMarkup(createElement(Markdown, { source: "a|b|c|d\n-|-|-|-\n1|2" }));
    expect(drawn.match(/<td/g)).toHaveLength(3);
    expect(drawn).toContain('<td colSpan="2"></td>');
  });

  it("aguenta o texto pela metade, como ele chega", () => {
    const whole = "## Conta\n\n1. **Folha** ÷ receita\n   - 28%\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nx\n```\nVeja [a lei](https://www.planalto.gov.br/x).[^1]";
    for (let i = 0; i <= whole.length; i++) expect(() => html(whole.slice(0, i))).not.toThrow();
  });

  it("título: sem os sustenidos do fim, e vazio enquanto o texto não chega", () => {
    expect(html("## Conta ##\n# C#\n### ")).toBe("<h3>Conta</h3><h2>C#</h2><h4></h4>");
    expect(html("#sem espaço")).toBe("<p>#sem espaço</p>");
  });

  it("o texto feito para travar não trava nem derruba a tela", () => {
    const started = performance.now();
    for (const piece of ["[", "[a](", "*", "**a", "_", "`", "|", "| a ", "> ", "- ", "1. ", "#", "\\", "[^", "*a _b ", "https://x.y/", "  - a\n", "| a |\n", "> - "]) for (const escapes of [false, true]) expect(() => html(piece.repeat(40_000 / piece.length), { escapes }), piece).not.toThrow();
    // A marca no começo, um vazio enorme e, no fim, o que não combina.
    for (const open of ["# ", "- ", "a|\n-", "---", "a|\n|"]) expect(() => html(`${open}${" ".repeat(40_000)}\u2028x|`), open).not.toThrow();
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 60_000);

  it("citação dentro de citação, sem fim, vira texto a partir de um nível", () => {
    expect(html("> > a")).toBe("<blockquote><blockquote><p>a</p></blockquote></blockquote>");
    expect(html(`${"> ".repeat(12)}a`).match(/<blockquote>/g)).toHaveLength(9);
  });
});

describe("na linha", () => {
  it("negrito, itálico, código, escape e quebra; conta e nome de campo não viram itálico", () => {
    expect(html("**a *b* c** _d_ `**e**` g<br>h")).toBe("<p><strong>a <em>b</em> c</strong> <em>d</em> <code>**e**</code> g<br/>h</p>");
    for (const same of ["5*3 e 4*2", "NOME_DO_CAMPO e OUTRO_NOME_AQUI", "2 * 3 * 4", "** solto", "a ** b ** c", "R$ 1.000,00 (*)"]) expect(parseInline(same), same).toEqual([same]);
  });

  it("a barra invertida só é escape para quem pede: no artigo do Suporte, o caminho do Windows fica inteiro", () => {
    const [path, sum] = ["Abra \\\\servidor\\.dados\\(2026)\\#notas", "5 \\* 3 \\* 2 e \\[x\\], **a \\_b\\_**, `\\*`"];
    expect(html(path)).toBe(`<p>${path}</p>`);
    expect(markdownText(path)).toBe(path);
    expect(html(sum, { escapes: true })).toBe("<p>5 * 3 * 2 e [x], <strong>a _b_</strong>, <code>\\*</code></p>");
    expect(markdownText(sum, { escapes: true })).toBe("5 * 3 * 2 e [x], a _b_, \\*");
    // Também dentro de lista, tabela, título e citação.
    expect(html("- a \\* b\n\n| \\_a |\n|---|\n| \\_b |\n\n# \\_c\n> \\_d", { escapes: true })).toBe("<ul><li>a * b</li></ul><div><table><thead><tr><th>_a</th></tr></thead><tbody><tr><td>_b</td></tr></tbody></table></div><h2>_c</h2><blockquote><p>_d</p></blockquote>");
  });

  it("link só com endereço seguro, imagem nunca é carregada e HTML vira texto", () => {
    expect(html("[a](https://x.com/y) [b](javascript:alert(1)) [c](/interno) [d](//fora) ![foto](https://x.com/a.png)")).toBe(
      '<p><a href="https://x.com/y">a</a> <span>b</span> <a href="/interno">c</a> <span>d</span> <a href="https://x.com/a.png">foto</a></p>',
    );
    expect(html("[b](javascript:alert`1`) [c](javascript:alert(1)) <img src=x onerror=alert(1)>")).toBe("<p><span>b</span> <span>c</span> &lt;img src=x onerror=alert(1)&gt;</p>");
    expect(html('[a](https://x.com/Fator_(R)) [b](https://x.com/(y)/z "título"). [c](https://x.com/(y)')).toBe('<p><a href="https://x.com/Fator_(R)">a</a> <a href="https://x.com/(y)/z">b</a>. [c](<a href="https://x.com/">https://x.com/</a>(y)</p>');
    expect(html("Veja https://www.gov.br/receita. Fim (https://x.com/a)")).toBe('<p>Veja <a href="https://www.gov.br/receita">https://www.gov.br/receita</a>. Fim (<a href="https://x.com/a">https://x.com/a</a>)</p>');
  });

  it("quem usa decide o que vira link e de onde é cada fonte", () => {
    const props = { linkOf: (u: string) => (u.includes("gov.br") ? u : null), noteOf: (n: number) => (n === 1 ? { href: "https://gov.br/1", title: "Lei" } : null) };
    expect(html("**a[^1]** b[^2] [c](https://x.com) https://y.com", props)).toBe('<p><strong>a<sup><a href="https://gov.br/1" title="Lei">1</a></sup></strong> b <span>c</span> <span>https://y.com</span></p>');
    expect(html("a[^1]")).toBe("<p>a</p>");
  });
});

it("o texto para copiar sai sem marcas, com lista, tabela e endereço", () => {
  const source = "## Fator R\n\nÉ a **folha** ÷ receita.[^1]\n\n1. Some\n   - salários\n2. Divida\n\n| Fator | Anexo |\n|---|---|\n| 28% | III |\n\nVeja [a lei](https://p.gov.br/x).";
  expect(markdownText(source)).toBe("Fator R\n\nÉ a folha ÷ receita.\n\n1. Some\n   - salários\n2. Divida\n\nFator | Anexo\n28% | III\n\nVeja a lei (https://p.gov.br/x).");
  expect(parseMarkdown("  \n\n")).toEqual([]);
});

describe("linhas JSON em fluxo", () => {
  const stream = (...chunks: (string | Uint8Array)[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const chunk of chunks) c.enqueue(typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk);
        c.close();
      },
    });
  const all = async (body: ReadableStream<Uint8Array>) => {
    const out: unknown[] = [];
    for await (const line of readJsonLines(body)) out.push(line);
    return out;
  };

  it("junta a linha partida em qualquer lugar, até no meio de um acento", async () => {
    const bytes = new TextEncoder().encode('{"t":"ação"}\n\n{"t":"é"}\n{"fim":1}');
    for (let cut = 0; cut <= bytes.length; cut++) expect(await all(stream(bytes.slice(0, cut), bytes.slice(cut))), String(cut)).toEqual([{ t: "ação" }, { t: "é" }, { fim: 1 }]);
  });

  it("a conexão que cai no meio lança; quem para de ler a solta", async () => {
    let released = false;
    const body = new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(new TextEncoder().encode('{"a":1}\n')), cancel: () => void (released = true) });
    for await (const line of readJsonLines(body)) {
      expect(line).toEqual({ a: 1 });
      break;
    }
    expect(released).toBe(true);
    const broken = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"a":1}\n'));
        setTimeout(() => c.error(new Error("caiu")), 1);
      },
    });
    await expect(all(broken)).rejects.toThrow("caiu");
  });
});
