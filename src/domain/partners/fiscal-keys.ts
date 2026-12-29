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

/** Os 44 números em grupos de 4, como no DANFE. */
const KEY_GROUPS = 11;
/** Palavra maior que isto não é chave, nem com pontuação, prefixo e extensão. */
const MAX_KEY_WORD = 100;

/** Inteira no começo da palavra, ou do tamanho de uma chave até a primeira pontuação. */
const LEADING_KEY = /^(?:\d{9}[0-9a-z]{12}\d{29}|\d{6}[0-9a-z]{12}\d{26})(?!\d)|^[0-9a-z]{43,51}(?![0-9a-z])/i;

/** A palavra sem o que as relações e os nomes de arquivo põem em volta da chave: "NFe", "Chave:", "-procNFe.xml". */
function bareKey(word: string): string {
  if (word.length > MAX_KEY_WORD) return "";
  const rest = word.replace(/^(NF3e|\D+)(?=\d)/i, "");
  return (LEADING_KEY.exec(rest)?.[0] ?? rest.replace(/[^0-9a-z]/gi, "")).toUpperCase();
}

/** O tamanho de uma chave, com um número a mais ou a menos, e quase só números (o CNPJ novo tem até 12 letras). O boleto tem 47 ou 48. */
const looksLikeKey = (text: string): boolean => /^(.{43,45}|.{49,51})$/.test(text) && text.replace(/\D/g, "").length >= 32;
/** Coluna de número no Excel: ele corta a chave em 15 algarismos e mostra "3,52611E+43". */
const isCut = (word: string): boolean => /^[\d.,]{1,20}E\+4[39]$/i.test(word);
const isGroup = (word = ""): boolean => /^(?=[a-z]*\d)[0-9a-z]{3,5}$/i.test(word);

/**
 * Chaves de acesso num texto colado (relação da Sefaz, coluna de planilha, livro fiscal, nomes de arquivo), sem repetir:
 * inteiras, com a pontuação do CNPJ ou em grupos de 4. `unread`: o que tem cara de chave e não é uma que se leia aqui
 * (número trocado, faltando ou cortado, ou documento de outro tipo), como estava no texto. As que o Excel cortou ficam
 * iguais, mas cada uma é uma nota: essas se repetem.
 */
export function readKeys(text: string): { keys: KeyInfo[]; unread: string[] } {
  const keys = new Map<string, KeyInfo>();
  const unread: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string): boolean => {
    const info = keyInfo(raw);
    if (info) keys.set(info.key, info);
    return info !== null;
  };
  const doubt = (text: string) => {
    if (!seen.has(text) || isCut(text)) unread.push(text);
    seen.add(text);
  };
  // A vírgula separa colunas, menos a de "3,52611E+43".
  const words = text.split(/[\s;|"']+|,(?!\d{1,15}E\+4)/i).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const bare = bareKey(words[i]);
    if (add(bare)) continue;
    if (looksLikeKey(bare) || isCut(words[i])) {
      doubt(words[i]);
      continue;
    }
    const group = words.slice(i, i + KEY_GROUPS);
    if (group.length < KEY_GROUPS) continue;
    const exact = group.filter((word) => word.length === 4).length;
    if (exact === KEY_GROUPS && add(group.join(""))) i += KEY_GROUPS - 1;
    // Com mais palavras curtas em volta, são colunas de um relatório, e não uma chave digitada errado.
    else if (exact >= KEY_GROUPS - 1 && group.every(isGroup) && !isGroup(words[i - 1]) && !isGroup(words[i + KEY_GROUPS])) {
      doubt(group.join(" "));
      i += KEY_GROUPS - 1;
    }
  }
  return { keys: [...keys.values()], unread };
}

export const keysIn = (text: string): KeyInfo[] => readKeys(text).keys;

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
