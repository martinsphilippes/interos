/**
 * Código do produto do catálogo: curto, sem espaços e único (ex.: ERP-WEB, TEF, CERT-A1-PJ). É a chave estável do
 * produto fora do sistema: a planilha de cadastro liga equipamentos e pacotes ao produto por ele, e uma reimportação
 * encontra o produto pelo código mesmo que o nome mude. Gravado em maiúsculas (ERP-web e ERP-WEB são o mesmo código).
 */

export const PRODUCT_CODE_MAX = 30;

/** Forma gravada e comparada do código (sem espaços nas pontas, em maiúsculas). */
export function normalizeProductCode(value: string): string {
  return value.trim().toLocaleUpperCase("pt-BR");
}

/** Problema do código já normalizado, ou null quando é válido. */
export function productCodeProblem(code: string): string | null {
  if (!code) return "Informe o código do produto";
  if (/\s/.test(code)) return "O código do produto não pode ter espaços";
  if (code.length > PRODUCT_CODE_MAX) return `Código do produto muito longo (máx. ${PRODUCT_CODE_MAX} caracteres)`;
  return null;
}

/**
 * Código sugerido a partir do nome (produtos criados antes do campo existir): sem acento, em maiúsculas, palavras
 * ligadas por hífen e, se já estiver em uso, com um número no fim ("Certificado A1" → CERTIFICADO-A1, CERTIFICADO-A1-2).
 */
export function suggestProductCode(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "PRODUTO";
  const cut = (value: string, max: number) => (value.length <= max ? value : value.slice(0, max).replace(/-+$/, ""));
  let code = cut(base, PRODUCT_CODE_MAX);
  for (let n = 2; taken.has(code); n++) code = `${cut(base, PRODUCT_CODE_MAX - String(n).length - 1)}-${n}`;
  return code;
}

/** Mesmo nome de produto: sem diferença de caixa nem de espaços (a regra de unicidade do catálogo). */
export function sameProductName(a: string, b: string): boolean {
  const key = (v: string) => v.trim().replace(/\s+/g, " ").toLowerCase();
  return key(a) === key(b);
}
