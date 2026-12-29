/**
 * Portal do Contador — XMLInter (seção 8.8): os tipos de documento fiscal e o que a chave de acesso já diz de cada um. Puro.
 *
 * Fica fora do leitor (`fiscal-xml.ts`) porque a tela usa estes nomes e não precisa carregar quem lê XML.
 */
import { isDayKey } from "./bank-calendar";
import { isValidCnpjAny, isValidCpf } from "../documents";

export const XML_KINDS = ["nfe", "nfce", "nfse", "cte", "nf3e", "nfcom", "nfag", "nfgas", "inutilizacao"] as const;
export type XmlKind = (typeof XML_KINDS)[number];

export const XML_TAXES = ["icms", "st", "difal", "fcp", "mono", "ipi", "ii", "pis", "cofins", "iss", "ibs", "cbs", "is", "issRet", "irrf", "csll", "inss", "pisRet", "cofinsRet", "pccRet"] as const;
export type XmlTax = (typeof XML_TAXES)[number];

export const XML_PURPOSES = ["complementar", "ajuste", "devolucao", "credito", "debito", "substituicao"] as const;
export type XmlPurpose = (typeof XML_PURPOSES)[number];

// ---------------------------------------------------------------------------
// Chaves de acesso
// ---------------------------------------------------------------------------

/** Só letras e números: entra na identidade da série. */
export const serieOf = (raw: string | undefined): string => (raw ?? "").replace(/[^0-9A-Za-z]/g, "").replace(/^0+(?=.)/, "").slice(0, 10) || "0";

/** Dígito da chave: módulo 11 da direita para a esquerda, pesos de 2 a 9; a letra do CNPJ novo vale o código dela menos 48. */
export function accessKeyDigit(body: string): string {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += (body.charCodeAt(body.length - 1 - i) - 48) * ((i % 8) + 2);
  const rest = sum % 11;
  return String(rest < 2 ? 0 : 11 - rest);
}

export const MODEL_KINDS: Record<string, XmlKind> = { "55": "nfe", "65": "nfce", "57": "cte", "67": "cte", "66": "nf3e", "62": "nfcom", "75": "nfag", "76": "nfgas" };

export interface KeyInfo {
  kind: XmlKind;
  /** Identidade da nota no escritório. */
  id: string;
  key: string;
  model?: string;
  serie?: string;
  number: number;
  month: string;
  issuer: string;
}

/** Documento escrito em 14 posições: CPF vem com zeros à esquerda. */
const docOfKey = (raw: string): string => (raw.startsWith("000") && isValidCpf(raw.slice(3)) && !isValidCnpjAny(raw) ? raw.slice(3) : raw);

/** O que a chave de acesso já diz (44 posições; 50 na nota de serviço nacional). null = não é uma chave de documento lido aqui. */
export function keyInfo(raw: string): KeyInfo | null {
  const key = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (/^\d{6}[0-9A-Z]{12}\d{26}$/.test(key)) {
    const kind = MODEL_KINDS[key.slice(20, 22)];
    const month = `20${key.slice(2, 4)}-${key.slice(4, 6)}`;
    if (!kind || !isDayKey(`${month}-01`)) return null;
    // Com letra no CNPJ, o dígito não recusa a chave: a regra é nova e errar aqui deixaria a nota de fora.
    if (/^\d+$/.test(key) && accessKeyDigit(key.slice(0, 43)) !== key[43]) return null;
    return { kind, id: key, key, model: key.slice(20, 22), serie: serieOf(key.slice(22, 25)), number: Number(key.slice(25, 34)), month, issuer: docOfKey(key.slice(6, 20)) };
  }
  if (/^\d{9}[0-9A-Z]{12}\d{29}$/.test(key)) {
    const aamm = key.slice(36, 40);
    if (!isDayKey(`20${aamm.slice(0, 2)}-${aamm.slice(2)}-01`)) return null;
    const issuer = docOfKey(key.slice(9, 23));
    const number = Number(key.slice(23, 36));
    return { kind: "nfse", id: serviceNoteId(issuer, number, aamm), key, number, month: `20${aamm.slice(0, 2)}-${aamm.slice(2)}`, issuer };
  }
  return null;
}

/** Onde a nota desta chave pode estar: na identidade dela ou, se outra nota já a ocupa, na própria chave. */
export const keyDocIds = ({ id, key }: Pick<KeyInfo, "id" | "key">): string[] => [...new Set([id, key])];

const KEY_GROUPS = 11;

/**
 * Chaves de acesso num texto colado (relação da Sefaz, coluna de planilha, livro fiscal), sem repetir: inteiras, com a
 * pontuação do CNPJ ou em grupos de 4, como no DANFE.
 */
export function keysIn(text: string): KeyInfo[] {
  const found = new Map<string, KeyInfo>();
  const add = (raw: string): boolean => {
    const info = keyInfo(raw.replace(/^(NF3e|NFCom|NFSe?|NFe|CTe)(?=\d)/i, ""));
    if (info) found.set(info.key, info);
    return info !== null;
  };
  const words = text.split(/[\s;,|"']+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    if (add(words[i])) continue;
    const group = words.slice(i, i + KEY_GROUPS);
    if (group.length === KEY_GROUPS && group.every((word) => word.length === 4) && add(group.join(""))) i += KEY_GROUPS - 1;
  }
  return [...found.values()];
}

/** A mesma nota sai no formato da prefeitura e no nacional: prestador, número e mês dizem que é uma só. */
export const serviceNoteId = (issuer: string, number: number, aamm: string) => `nfse-${issuer}-${number}-${aamm}`;

/**
 * Número da nota de serviço. Há prefeitura que escreve o ano e mais onze posições ("202600000000123"), e no padrão nacional
 * a mesma nota é a 123: fica só a sequência, senão a nota que chega dos dois jeitos conta duas vezes.
 */
export function serviceNumberOf(raw: string | undefined): number {
  const digits = (raw ?? "").replace(/\D/g, "");
  return Number(/^20\d\d(\d{11})$/.exec(digits)?.[1] ?? digits.slice(-15));
}
