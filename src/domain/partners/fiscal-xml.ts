/**
 * Portal do Contador — XMLInter (seção 8.8): lê o XML de um documento fiscal e diz o que ele é. Puro.
 *
 * Um arquivo pode trazer uma nota, um evento (cancelamento, carta de correção), uma inutilização ou dezenas de notas de
 * serviço. O embrulho varia por sistema e por prefeitura: por isso a leitura procura os documentos conhecidos onde
 * estiverem, em vez de exigir um arquivo de um formato só. Nada aqui consulta a Sefaz nem confere assinatura.
 */
import { SaxesParser } from "saxes";
import { isDayKey } from "./bank-calendar";
import { MODEL_KINDS, keyInfo, serieOf, serviceNoteId, serviceNumberOf, type XmlKind, type XmlPurpose, type XmlTax } from "./fiscal-keys";
import { clip } from "../../lib/text";

export type XmlStatus = "autorizada" | "cancelada" | "denegada" | "sem-autorizacao";

export interface XmlParty {
  /** CNPJ ou CPF, sem máscara. Quem é de fora do país ou não foi identificado não tem. */
  doc?: string;
  name?: string;
}

export interface XmlNoteDoc {
  type: "nota";
  kind: XmlKind;
  /** Identidade no escritório: a chave de acesso ou, na nota de serviço, `nfse-<prestador>-<número>-<AAMM>`. */
  id: string;
  key?: string;
  model?: string;
  serie?: string;
  number: number;
  issuedOn: string;
  /** Mês a que a nota pertence: o da emissão; na nota de serviço, o da competência. */
  month: string;
  issuer: XmlParty;
  /** Destinatário, tomador do serviço ou quem paga o frete. */
  recipient?: XmlParty;
  /** Demais participantes do frete ou do serviço. */
  others: XmlParty[];
  /** NF-e de entrada, emitida por quem recebeu a mercadoria. */
  entry?: true;
  purpose?: XmlPurpose;
  nature?: string;
  cfops: string[];
  /** Centavos, já sem o desconto dado na nota. */
  total: number;
  /** Centavos. */
  discount?: number;
  taxes: Partial<Record<XmlTax, number>>;
  status: XmlStatus;
  protocol?: string;
  /** A autorização é de outra versão desta nota: o XML foi gerado de novo depois. */
  mismatch?: true;
  /** Chave da nota que esta substitui. */
  replaces?: string;
  /** O mesmo no formato das prefeituras, que só diz o número: do mesmo prestador, em mês que o XML não informa. */
  replacesNumber?: number;
  cancelledAt?: string;
}

export interface XmlEventDoc {
  type: "evento";
  /** Nota a que se refere. */
  noteId: string;
  key?: string;
  kind: XmlKind;
  code: string;
  seq: number;
  label: string;
  at: string;
  protocol?: string;
  /** Justificativa do cancelamento ou texto da correção. */
  text?: string;
  cancels: boolean;
  /** Quem registrou: na manifestação, é o destinatário. */
  author?: string;
}

export interface XmlVoidDoc {
  type: "inutilizacao";
  id: string;
  kind: "inutilizacao";
  model: string;
  serie: string;
  from: number;
  to: number;
  issuer: XmlParty;
  issuedOn: string;
  month: string;
  protocol?: string;
  text?: string;
}

export type XmlDoc = XmlNoteDoc | XmlEventDoc | XmlVoidDoc;

export interface XmlPiece {
  doc: XmlDoc;
  /** XML só deste documento, quando o arquivo traz mais de um. */
  source?: string;
}

export interface XmlRefusal {
  reason: string;
  /** Formato que ainda não é lido: vai, sem conteúdo, para a Intercert saber o que falta. */
  format?: string;
  /** Peça que costuma acompanhar a nota (a autorização, um resumo): só é motivo quando o arquivo não traz mais nada. */
  aside?: true;
}

export interface XmlReading {
  pieces: XmlPiece[];
  refused: XmlRefusal[];
}

/** O arquivo não pode ser lido; a mensagem vai para a tela. */
export class XmlProblem extends Error {}

// ---------------------------------------------------------------------------
// Texto e árvore
// ---------------------------------------------------------------------------

/**
 * Bytes para texto. Muito sistema declara uma codificação e grava outra: vale o que os bytes dizem. Acento em UTF-8 só é
 * válido em UTF-8; o que não for é o ISO-8859-1 (ou Windows-1252) dos sistemas antigos.
 */
export function decodeXml(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Sem a marca de codificação e os espaços em volta: há sistema que deixa uma linha em branco antes ou lixo nulo depois. */
function trimmed(raw: string): string {
  let from = 0;
  let to = raw.length;
  const blank = (i: number) => raw.charCodeAt(i) <= 32 || raw.charCodeAt(i) === 0xfeff;
  while (from < to && blank(from)) from++;
  while (to > from && blank(to - 1)) to--;
  return raw.slice(from, to);
}

interface XmlNode {
  /** Sem o prefixo e em minúsculas: "nfe:infNFe" e "infNfe" são a mesma coisa (cada prefeitura escreve de um jeito). */
  tag: string;
  /** Como está no arquivo, sem o prefixo. */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
  parent?: XmlNode;
  /** Trecho do arquivo, do "<" que abre ao ">" que fecha. */
  start: number;
  end: number;
}

const MAX_DEPTH = 60;
const MAX_ELEMENTS = 500_000;
const TOO_BIG = "O arquivo é grande demais para ser lido.";

function parseTree(raw: string): { root: XmlNode; source: string } {
  const source = trimmed(raw);
  if (!source) throw new XmlProblem("O arquivo está vazio.");
  const parser = new SaxesParser();
  let root: XmlNode | undefined;
  let current: XmlNode | undefined;
  let depth = 0;
  let elements = 0;
  let start = 0;
  // Só o DOCTYPE define entidade, e nota fiscal não tem um: recusar aqui fecha a porta para "bomba" e arquivo externo.
  parser.on("doctype", () => {
    throw new XmlProblem("O arquivo não é um XML de nota fiscal.");
  });
  parser.on("opentagstart", () => {
    start = source.lastIndexOf("<", parser.position - 1);
  });
  parser.on("opentag", (tag) => {
    if (++depth > MAX_DEPTH || ++elements > MAX_ELEMENTS) throw new XmlProblem(TOO_BIG);
    const name = tag.name.slice(tag.name.indexOf(":") + 1);
    const node: XmlNode = { tag: name.toLowerCase(), name, attrs: tag.attributes, children: [], text: "", parent: current, start, end: 0 };
    current?.children.push(node);
    root ??= node;
    current = node;
  });
  const append = (text: string) => {
    if (current) current.text += text;
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (!current) return;
    current.end = parser.position;
    current = current.parent;
    depth--;
  });
  try {
    parser.write(source).close();
  } catch (error) {
    if (error instanceof XmlProblem) throw error;
    throw new XmlProblem("O arquivo está corrompido ou incompleto.");
  }
  return { root: root!, source };
}

const child = (node: XmlNode | undefined, tag: string): XmlNode | undefined => {
  const wanted = tag.toLowerCase();
  return node?.children.find((c) => c.tag === wanted);
};
const at = (node: XmlNode | undefined, ...path: string[]): XmlNode | undefined => path.reduce(child, node);
const value = (node: XmlNode | undefined, ...path: string[]): string | undefined => at(node, ...path)?.text.trim() || undefined;

/** Primeiro com este nome em qualquer nível abaixo. */
function find(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  const wanted = tag.toLowerCase();
  const queue = [...(node?.children ?? [])];
  for (let i = 0; i < queue.length; i++) {
    if (queue[i].tag === wanted) return queue[i];
    // Um a um: `push(...filhos)` estoura a pilha num arquivo com centenas de milhares deles.
    for (const next of queue[i].children) queue.push(next);
  }
  return undefined;
}

/** Conta feita uma vez por embrulho: num lote, milhares de notas têm o mesmo pai, e refazê-la em cada uma levaria minutos. */
function once<T>(compute: (node: XmlNode) => T): (node: XmlNode) => T {
  const known = new WeakMap<XmlNode, { result: T }>();
  return (node) => {
    let entry = known.get(node);
    if (!entry) known.set(node, (entry = { result: compute(node) }));
    return entry.result;
  };
}

/**
 * XML de um documento só, tirado de um arquivo com vários. Leva os `xmlns` declarados em volta: sem eles o trecho não
 * abre, e a assinatura, que os inclui, deixaria de conferir.
 */
function sourceOf(node: XmlNode, source: string): string {
  const inherited = new Map<string, string>();
  for (let up = node.parent; up; up = up.parent) for (const [name, uri] of Object.entries(up.attrs)) if (/^xmlns(:|$)/.test(name) && !inherited.has(name)) inherited.set(name, uri);
  const own = source.slice(node.start, node.end);
  const name = /^<[^\s/>]+/.exec(own)?.[0] ?? "";
  const missing = [...inherited].filter(([k]) => !(k in node.attrs)).map(([k, uri]) => ` ${k}="${uri.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;")}"`);
  return `<?xml version="1.0" encoding="UTF-8"?>${name}${missing.join("")}${own.slice(name.length)}`;
}

// ---------------------------------------------------------------------------
// Valores
// ---------------------------------------------------------------------------

/** "1234.56", "1234,56" ou "1.234,56" em centavos. */
export function centsOf(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const plain = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  if (!/^-?\d{1,13}(\.\d+)?$/.test(plain)) return undefined;
  return Math.round(Number(plain) * 100);
}

/** Dia como está escrito, sem converter o fuso: a nota das 22h do dia 30 é do dia 30 em qualquer lugar. */
export function dayOf(raw: string | undefined): string | undefined {
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(raw ?? "");
  const day = br ? `${br[3]}-${br[2]}-${br[1]}` : (raw ?? "").slice(0, 10);
  return isDayKey(day) && day >= "2000-01-01" && day <= "2099-12-31" ? day : undefined;
}

/** Dia e, se houver, hora, também como estão escritos: "2026-11-30T22:15". */
const momentOf = (raw: string | undefined): string | undefined => {
  const day = dayOf(raw);
  const time = /[T ]([01]\d|2[0-3]):([0-5]\d)/.exec((raw ?? "").slice(0, 20));
  return day && time ? `${day}T${time[1]}:${time[2]}` : day;
};

/** Competência das prefeituras: uma data inteira ("2026-11-01", "20261101", "1/11/2026") ou só o mês ("202611", "11/2026", "11-2026"). */
function monthOfText(raw: string | undefined): string | undefined {
  const day = dayOf(raw);
  if (day) return day.slice(0, 7);
  const text = raw ?? "";
  const yearFirst = /^(20\d{2})-?(0[1-9]|1[0-2])(?:-?(?:0[1-9]|[12]\d|3[01]))?$/.exec(text);
  if (yearFirst) return `${yearFirst[1]}-${yearFirst[2]}`;
  const yearLast = /^(?:\d{1,2}[/-])?(0?[1-9]|1[0-2])[/-](20\d{2})(?!\d)/.exec(text);
  return yearLast ? `${yearLast[2]}-${yearLast[1].padStart(2, "0")}` : undefined;
}

/** Numa linha só e sem o que o banco recusa ou a tela não mostra. */
const clean = (raw: string | undefined, max = 300): string => clip((raw ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim(), max);
const protocolOf = (answer: XmlNode | undefined): string | undefined => clean(value(answer, "nProt"), 40) || undefined;

const cleanDoc = (raw: string | undefined): string | undefined => {
  const doc = (raw ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  return (doc.length === 14 || doc.length === 11) && !/^0+$/.test(doc) ? doc : undefined;
};
const cleanName = (raw: string | undefined): string | undefined => clean(raw, 150) || undefined;

const party = (node: XmlNode | undefined): XmlParty | undefined => {
  if (!node) return undefined;
  const doc = cleanDoc(value(node, "CNPJ") ?? value(node, "CPF"));
  const name = cleanName(value(node, "xNome"));
  return doc || name ? { ...(doc ? { doc } : {}), ...(name ? { name } : {}) } : undefined;
};

/** Só os impostos com valor. O que vem em mais de um campo já chega somado, em centavos. */
const taxesOf = (raw: Partial<Record<XmlTax, string | number | undefined>>): Partial<Record<XmlTax, number>> =>
  Object.fromEntries(
    Object.entries(raw).flatMap(([k, v]) => {
      const cents = typeof v === "number" ? v : centsOf(v);
      return cents ? [[k, cents]] : [];
    }),
  );
const sumOf = (...raw: (string | undefined)[]): number => raw.reduce((sum, v) => sum + (centsOf(v) ?? 0), 0);

/** O texto do arquivo escolhe a linha da tabela: "constructor" e parecidos não podem achar nada. */
const lookup = <T>(table: Record<string, T>, key: string | undefined): T | undefined => (key !== undefined && Object.hasOwn(table, key) ? table[key] : undefined);

const wholeNumber = (raw: string | undefined): number => {
  const n = Number((raw ?? "").replace(/\D/g, "").slice(-15));
  return Number.isSafeInteger(n) ? n : 0;
};

/** Documentos distintos, sem quem já aparece como emitente ou destinatário. */
function othersOf(parties: readonly (XmlParty | undefined)[], main: readonly (XmlParty | undefined)[]): XmlParty[] {
  const seen = new Set(main.map((p) => p?.doc));
  return parties.flatMap((p) => {
    if (!p?.doc || seen.has(p.doc)) return [];
    seen.add(p.doc);
    return [p];
  });
}

// ---------------------------------------------------------------------------
// Notas da Sefaz: NF-e, NFC-e, CT-e e contas de consumo
// ---------------------------------------------------------------------------

/** Onde fica o conteúdo de cada nota da Sefaz. */
const DFE_FORMATS = new Map<string, string>([
  ...["NFe", "NF3e", "NFCom", "NFAg", "NFGas"].map((name): [string, string] => [name.toLowerCase(), `inf${name}`]),
  ["cte", "infCte"],
  ["cteos", "infCte"],
  ["ctesimp", "infCte"],
]);
/** Respostas da Sefaz guardadas ao lado das notas (`protNFe` e parecidas), pela chave de cada uma. */
const answersIn = once((wrapper) => {
  const answers = new Map<string, XmlNode>();
  for (const node of wrapper.children) {
    const answer = /^prot(nfe|cte|nf3e|nfcom|nfag|nfgas)$/.test(node.tag) ? child(node, "infProt") : undefined;
    const key = answer?.children.find((c) => /^ch(nfe|cte|nf3e|nfcom|nfag|nfgas)$/.test(c.tag))?.text.trim();
    if (answer && key && !answers.has(key)) answers.set(key, answer);
  }
  return answers;
});

const AUTHORIZED = new Set(["100", "150"]);
const CANCELLED = new Set(["101", "151", "155"]);
const DENIED = new Set(["110", "205", "301", "302", "303"]);

/** Finalidade: cada documento tem o seu campo e os seus números. */
const PURPOSES: Partial<Record<XmlKind, { field: string; codes: Record<string, XmlPurpose> }>> = {
  nfe: { field: "finNFe", codes: { "2": "complementar", "3": "ajuste", "4": "devolucao", "5": "credito", "6": "debito" } },
  cte: { field: "tpCTe", codes: { "1": "complementar", "3": "substituicao", "6": "substituicao" } },
  nf3e: { field: "finNF3e", codes: { "2": "substituicao" } },
  nfcom: { field: "finNFCom", codes: { "3": "substituicao", "4": "ajuste" } },
  nfag: { field: "finNFAg", codes: { "3": "substituicao" } },
  nfgas: { field: "finNFGas", codes: { "3": "substituicao" } },
};

/** "A Sefaz recusou esta nota: Duplicidade de NF-e." */
function rejected(what: string, answer: XmlNode | undefined): string {
  const why = clean(value(answer, "xMotivo")).replace(/\.+$/, "");
  return `A Sefaz recusou ${what}${why ? `: ${why}` : ""}.`;
}

/** Quem paga o frete: um dos participantes, pelo número, ou outra empresa. */
function freightPayer(inf: XmlNode): XmlParty | undefined {
  const ide = child(inf, "ide");
  const other = at(ide, "toma4") ?? child(inf, "toma");
  if (other) return party(other);
  const index = value(at(ide, "toma3") ?? at(ide, "toma03"), "toma");
  return party(child(inf, ["rem", "exped", "receb", "dest"][Number(index)] ?? ""));
}

/** Nota da Sefaz e, ao lado dela, a autorização (`protNFe`). */
function readDfe(node: XmlNode): XmlDoc | XmlRefusal | null {
  const content = DFE_FORMATS.get(node.tag);
  const inf = content && child(node, content);
  if (!inf) return null;
  const ide = child(inf, "ide");
  if (value(ide, "tpAmb") === "2") return { reason: "É uma nota de teste (homologação), sem valor fiscal." };
  const info = keyInfo((inf.attrs.Id ?? "").replace(/^[A-Za-z0-9]*?(?=[0-9A-Z]{44}$)/, ""));
  if (!info) return { reason: "A chave de acesso da nota não confere." };
  const issuedOn = dayOf(value(ide, "dhEmi") ?? value(ide, "dEmi"));
  if (!issuedOn) return { reason: "A nota está sem a data de emissão." };

  const answer = node.parent && answersIn(node.parent).get(info.key);
  const code = value(answer, "cStat") ?? "";
  if (answer && !AUTHORIZED.has(code) && !CANCELLED.has(code) && !DENIED.has(code)) return { reason: rejected("esta nota", answer) };
  const digest = value(node, "Signature", "SignedInfo", "Reference", "DigestValue");
  const authorizedDigest = value(answer, "digVal");

  const issuer = party(child(inf, "emit"));
  const isFreight = info.kind === "cte";
  const dest = party(child(inf, "dest"));
  const recipient = isFreight ? freightPayer(inf) : dest;
  const total = child(inf, "total");
  const icms = child(total, "ICMSTot");
  const services = child(total, "ISSQNtot");
  const withheld = child(total, "retTrib") ?? child(total, "vRetTribTot");
  const reform = child(total, "IBSCBSTot") ?? find(child(inf, "imp"), "gIBSCBS");
  const freightTax = at(inf, "imp", "ICMS");
  const freightFederal = at(inf, "imp", "infTribFed");
  const freightShare = at(inf, "imp", "ICMSUFFim");
  const cfops = isFreight ? [value(ide, "CFOP")] : inf.children.filter((c) => c.tag === "det").map((det) => value(find(det, "prod"), "CFOP"));
  const purposes = PURPOSES[info.kind === "nfce" ? "nfe" : info.kind];
  const purpose = purposes && lookup(purposes.codes, value(ide, purposes.field));
  // O frete e as contas de consumo dizem a chave do documento que substituem; a NF-e não tem substituição.
  const replaced = isFreight ? child(at(inf, "infCTeNorm", "infCteSub") ?? child(inf, "infCteSub"), "chCte") : at(inf, "gSub", `ch${node.tag}`);
  const replaces = keyInfo(replaced?.text ?? "");
  const amount = isFreight ? (value(inf, "vPrest", "vTPrest") ?? value(total, "vTPrest")) : (value(icms, "vNF") ?? value(total, "vNF"));
  const discount = centsOf(value(icms, "vDesc") ?? value(total, "vDesc"));
  const protocol = protocolOf(answer);
  // Na nota de mercadoria com serviço, os dois totais somam itens diferentes.
  const both = (tag: string) => sumOf(value(icms, tag), value(services, tag)) || (value(total, tag) ?? value(freightFederal, tag));
  return {
    type: "nota",
    kind: info.kind,
    id: info.id,
    key: info.key,
    // Da chave, que já foi conferida: o que o arquivo escreve à parte entra em identificador e pode ser qualquer coisa.
    model: info.model,
    serie: info.serie,
    number: info.number,
    issuedOn,
    month: issuedOn.slice(0, 7),
    issuer: { doc: issuer?.doc ?? info.issuer, ...(issuer?.name ? { name: issuer.name } : {}) },
    ...(recipient ? { recipient } : {}),
    others: isFreight ? othersOf(["rem", "dest", "exped", "receb"].map((tag) => party(child(inf, tag))), [issuer, recipient]) : [],
    ...(value(ide, "tpNF") === "0" || value(ide, "indNotaEntrada") === "1" ? { entry: true as const } : {}),
    ...(purpose ? { purpose } : {}),
    ...(value(ide, "natOp") ? { nature: clean(value(ide, "natOp"), 80) } : {}),
    cfops: [...new Set(cfops.flatMap((c) => (c && /^\d{4}$/.test(c) ? [c] : [])))].slice(0, 20),
    total: centsOf(amount) ?? 0,
    ...(discount && discount > 0 ? { discount } : {}),
    taxes: taxesOf({
      icms: value(icms, "vICMS") ?? value(find(freightTax, "vICMS") ?? find(freightTax, "vICMSOutraUF")),
      st: value(icms, "vST"),
      difal: value(icms, "vICMSUFDest") ?? value(freightShare, "vICMSUFFim"),
      fcp: sumOf(value(icms, "vFCP"), value(icms, "vFCPUFDest"), value(icms, "vFCPST"), value(freightShare, "vFCPUFFim")),
      mono: sumOf(value(icms, "vICMSMono"), value(icms, "vICMSMonoReten")),
      ipi: value(icms, "vIPI"),
      ii: value(icms, "vII"),
      pis: both("vPIS"),
      cofins: both("vCOFINS"),
      iss: value(services, "vISS"),
      issRet: value(services, "vISSRet"),
      ibs: value(reform, "gIBS", "vIBS") ?? value(reform, "vIBS"),
      cbs: value(reform, "gCBS", "vCBS"),
      is: value(total, "ISTot", "vIS"),
      irrf: value(withheld, "vIRRF") ?? value(freightFederal, "vIR"),
      csll: value(withheld, "vRetCSLL") ?? value(freightFederal, "vCSLL"),
      inss: value(withheld, "vRetPrev") ?? value(freightFederal, "vINSS"),
      pisRet: value(withheld, "vRetPIS"),
      cofinsRet: value(withheld, "vRetCOFINS"),
    }),
    status: CANCELLED.has(code) ? "cancelada" : DENIED.has(code) ? "denegada" : answer ? "autorizada" : "sem-autorizacao",
    ...(replaces && replaces.key !== info.key ? { replaces: replaces.key } : {}),
    ...(protocol ? { protocol } : {}),
    ...(digest && authorizedDigest && digest !== authorizedDigest ? { mismatch: true as const } : {}),
  };
}

// ---------------------------------------------------------------------------
// Eventos e inutilização
// ---------------------------------------------------------------------------

const REQUEST_ONLY = "É o pedido enviado, sem a resposta da Sefaz. Importe o XML do evento já registrado.";
/** Evento registrado, com ou sem o vínculo à nota, e cancelamento fora do prazo. */
const REGISTERED = new Set(["134", "135", "136", "155"]);
const EVENT_LABELS: Record<string, string> = {
  "110110": "Carta de correção",
  "110111": "Cancelamento",
  "110112": "Cancelamento por substituição",
  "110140": "Autorização prévia em contingência",
  "210200": "Confirmação da operação",
  "210210": "Ciência da operação",
  "210220": "Desconhecimento da operação",
  "210240": "Operação não realizada",
};
const CANCEL_CODES = new Set(["110111", "110112"]);

/** `procEventoNFe`, `procEventoCTe`…: o evento e a resposta que o registrou. */
function readEvent(node: XmlNode): XmlDoc | XmlRefusal | null {
  const request = child(node.children.find((c) => /^evento/.test(c.tag)), "infEvento");
  if (!request) return null;
  if (value(request, "tpAmb") === "2") return { reason: "É um evento de teste (homologação), sem valor fiscal." };
  const answer = child(node.children.find((c) => /^retevento/.test(c.tag)), "infEvento");
  if (!answer) return { reason: REQUEST_ONLY };
  if (!REGISTERED.has(value(answer, "cStat") ?? "")) return { reason: rejected("este evento", answer) };
  const info = keyInfo(request.children.find((c) => /^ch(nfe|cte|nf3e|nfcom|nfag|nfgas)$/.test(c.tag))?.text ?? "");
  if (!info) return node.tag === "proceventomdfe" ? { reason: "Formato ainda não lido: MDF-e (manifesto de carga).", format: "MDF-e" } : { reason: "A chave de acesso do evento não confere." };
  const code = value(request, "tpEvento") ?? "";
  if (!/^\d{6}$/.test(code)) return { reason: "O evento não diz o tipo." };
  const detail = child(request, "detEvento");
  // A correção do CT-e vem campo a campo; a da NF-e, num texto só.
  const fixes = find(detail, "infCorrecao")?.parent?.children.flatMap((c) => (value(c, "valorAlterado") ? [`${value(c, "campoAlterado")}: ${value(c, "valorAlterado")}`] : []));
  const text = value(find(detail, "xJust")) ?? value(find(detail, "xCorrecao")) ?? fixes?.join("; ");
  const protocol = protocolOf(answer);
  const author = cleanDoc(value(request, "CNPJ") ?? value(request, "CPF"));
  return {
    type: "evento",
    noteId: info.id,
    key: info.key,
    kind: info.kind,
    code,
    seq: wholeNumber(value(request, "nSeqEvento")) || 1,
    label: EVENT_LABELS[code] ?? (clean(value(find(detail, "descEvento")), 80) || `Evento ${code}`),
    at: momentOf(value(answer, "dhRegEvento")) ?? momentOf(value(request, "dhEvento")) ?? "",
    cancels: CANCEL_CODES.has(code),
    ...(protocol ? { protocol } : {}),
    ...(text ? { text: clean(text, 1000) } : {}),
    ...(author ? { author } : {}),
  };
}

/** Evento da nota de serviço nacional: `evento > infEvento > pedRegEvento > infPedReg`. */
const SERVICE_CANCELS = new Set(["e101101", "e105102", "e105104", "e305101"]);
const SERVICE_EVENT_LABELS: Record<string, string> = {
  e101101: "Cancelamento",
  e105102: "Cancelamento por substituição",
  e101103: "Pedido de cancelamento em análise",
  e105104: "Cancelamento aceito pela prefeitura",
  e105105: "Cancelamento recusado pela prefeitura",
  e202201: "Confirmação do prestador",
  e203202: "Confirmação do tomador",
  e204203: "Confirmação do intermediário",
  e205204: "Confirmação tácita",
  e202205: "Rejeição do prestador",
  e203206: "Rejeição do tomador",
  e204207: "Rejeição do intermediário",
  e205208: "Anulação da rejeição",
  e305101: "Cancelamento pela prefeitura",
  e305102: "Bloqueio pela prefeitura",
  e305103: "Desbloqueio pela prefeitura",
};

function readServiceEvent(node: XmlNode): XmlDoc | XmlRefusal | null {
  const registered = child(node, "infEvento");
  const request = at(registered, "pedRegEvento", "infPedReg");
  // O `evento` da NF-e tem o mesmo nome: sozinho, é o pedido sem a resposta.
  if (!request) return registered ? { reason: REQUEST_ONLY } : null;
  if (value(request, "tpAmb") === "2") return { reason: "É um evento de teste (homologação), sem valor fiscal." };
  const info = keyInfo(value(request, "chNFSe") ?? "");
  const detail = request.children.find((c) => /^e\d{6}$/.test(c.tag));
  if (!info || !detail) return { reason: "A chave de acesso do evento não confere." };
  const text = value(detail, "xMotivo");
  const author = cleanDoc(value(request, "CNPJAutor") ?? value(request, "CPFAutor"));
  return {
    type: "evento",
    noteId: info.id,
    key: info.key,
    kind: "nfse",
    code: detail.tag,
    seq: wholeNumber(value(registered, "nSeqEvento")) || 1,
    label: SERVICE_EVENT_LABELS[detail.tag] ?? (clean(value(detail, "xDesc"), 80) || `Evento ${detail.tag.slice(1)}`),
    at: momentOf(value(registered, "dhProc")) ?? momentOf(value(request, "dhEvento")) ?? "",
    cancels: SERVICE_CANCELS.has(detail.tag),
    ...(text ? { text: clean(text, 1000) } : {}),
    ...(author ? { author } : {}),
  };
}

/** Números que a empresa pulou e declarou à Sefaz. A resposta sozinha já traz tudo. */
function readVoid(node: XmlNode): XmlDoc | XmlRefusal | null {
  const answer = /^retinut/.test(node.tag) ? child(node, "infInut") : child(node.children.find((c) => /^retinut/.test(c.tag)), "infInut");
  const request = child(node.children.find((c) => /^inut/.test(c.tag)), "infInut");
  if (!answer) return request || /^inut/.test(node.tag) ? { reason: "É o pedido de inutilização, sem a resposta da Sefaz." } : null;
  if (value(answer, "tpAmb") === "2") return { reason: "É uma inutilização de teste (homologação), sem valor fiscal." };
  if (value(answer, "cStat") !== "102") return { reason: rejected("esta inutilização", answer) };
  const field = (...tags: string[]) => tags.map((t) => value(answer, t) ?? value(request, t)).find(Boolean);
  const issuer = cleanDoc(field("CNPJ", "CPF"));
  const model = field("mod") ?? "";
  const from = wholeNumber(field("nNFIni", "nCTIni"));
  const to = wholeNumber(field("nNFFin", "nCTFin"));
  const issuedOn = dayOf(value(answer, "dhRecbto"));
  if (!issuer || !lookup(MODEL_KINDS, model) || !from || to < from || !issuedOn) return { reason: "A inutilização está incompleta." };
  const serie = serieOf(field("serie"));
  const protocol = protocolOf(answer);
  const text = value(request, "xJust");
  return {
    type: "inutilizacao",
    kind: "inutilizacao",
    id: `inut-${issuer}-${model}-${serie}-${issuedOn.slice(2, 4)}-${from}-${to}`,
    model,
    serie,
    from,
    to,
    issuer: { doc: issuer },
    issuedOn,
    month: issuedOn.slice(0, 7),
    ...(protocol ? { protocol } : {}),
    ...(text ? { text: clean(text, 1000) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Notas de serviço
// ---------------------------------------------------------------------------

type ServiceNote = Omit<XmlNoteDoc, "type" | "kind" | "id" | "cfops" | "others" | "status"> & { others?: XmlParty[]; cancelled?: boolean };

/**
 * A identidade vem da chave nacional, quando há: é só por ela que o cancelamento encontra a nota. Com chave, o prestador pode
 * não ter documento: é o de fora do país, na nota que o próprio tomador emitiu.
 */
function serviceNote({ cancelled, others, ...note }: ServiceNote, id?: string): XmlDoc | XmlRefusal {
  if (!id && !note.issuer.doc) return { reason: "A nota de serviço não diz o CNPJ do prestador." };
  if (![note.issuer, note.recipient, ...(others ?? [])].some((p) => p?.doc)) return { reason: "A nota de serviço não diz o CNPJ nem o CPF de ninguém." };
  if (!note.number) return { reason: "A nota de serviço está sem número." };
  return {
    type: "nota",
    kind: "nfse",
    id: id ?? serviceNoteId(note.issuer.doc!, note.number, `${note.issuedOn.slice(2, 4)}${note.issuedOn.slice(5, 7)}`),
    ...note,
    others: othersOf(others ?? [], [note.issuer, note.recipient]),
    cfops: [],
    status: cancelled ? "cancelada" : "autorizada",
  };
}

/** Valor do serviço sem o desconto incondicionado: é o que entra na receita, como na NF-e, cujo total já vem sem ele. */
function netOf(gross: string | undefined, discount: string | undefined): { total: number; discount?: number } {
  const [total, off] = [centsOf(gross) ?? 0, centsOf(discount) ?? 0];
  return off > 0 && off <= total ? { total: total - off, discount: off } : { total };
}

/**
 * O que foi retido em cada código de `tpRetPisCofins`, o mesmo no padrão nacional e em São Paulo. Os códigos 1 (retidos) e 2
 * (não retidos) são os antigos, de quando o campo só falava de PIS e COFINS.
 */
const WITHHELD: Record<string, readonly ("pis" | "cofins" | "csll")[]> = {
  "3": ["pis", "cofins", "csll"],
  "4": ["pis", "cofins"],
  "5": ["pis"],
  "6": ["cofins"],
  "7": ["cofins", "csll"],
  "8": ["csll"],
  "9": ["pis", "csll"],
};
const WITHHELD_TAX = { pis: "pisRet", cofins: "cofinsRet", csll: "csll" } as const;

/**
 * PIS, COFINS e CSLL no padrão nacional. `vPis` e `vCofins` são os do próprio prestador, com ou sem retenção; o que o tomador
 * reteve vem num valor só, em `vRetCSLL`, e o código diz de quais impostos ele é (NT 007). No código antigo 1, os campos
 * traziam o valor retido.
 */
function nationalContributions(federal: XmlNode | undefined): Partial<Record<XmlTax, string | undefined>> {
  const own = child(federal, "piscofins");
  const [pis, cofins, retained, code] = [value(own, "vPis"), value(own, "vCofins"), value(federal, "vRetCSLL"), value(own, "tpRetPisCofins")];
  if (code === "1") return { pisRet: pis, cofinsRet: cofins, csll: retained };
  const taxes = lookup(WITHHELD, code) ?? ["csll"];
  return { pis, cofins, [taxes.length === 1 ? WITHHELD_TAX[taxes[0]] : "pccRet"]: retained };
}

const NO_SERVICE_DATE = { reason: "A nota de serviço está sem a data de emissão." };

/** Padrão nacional. O emitente (`emit`) pode ser o tomador; quem presta o serviço está na declaração (DPS). */
function readNationalNote(node: XmlNode): XmlDoc | XmlRefusal | null {
  const inf = child(node, "infNFSe");
  const dps = at(inf, "DPS", "infDPS");
  if (!inf || !dps) return null;
  if (value(dps, "tpAmb") === "2") return { reason: "É uma nota de teste (homologação), sem valor fiscal." };
  const info = keyInfo((inf.attrs.Id ?? "").replace(/^NFS/, ""));
  if (!info) return { reason: "A chave de acesso da nota não confere." };
  const issuedOn = dayOf(value(inf, "dhProc")) ?? dayOf(value(dps, "dhEmi"));
  if (!issuedOn) return NO_SERVICE_DATE;
  const emitter = party(child(inf, "emit"));
  const provider = party(child(dps, "prest"));
  // Emitida pelo tomador, a chave traz o CNPJ dele: sem o do prestador (de fora do país), a compra viraria venda de quem comprou.
  const byProvider = (value(dps, "tpEmit") ?? "1") === "1";
  const doc = provider?.doc ?? (byProvider ? info.issuer : undefined);
  const name = provider?.name ?? (emitter?.doc === doc ? emitter?.name : undefined);
  const recipient = party(child(dps, "toma"));
  const service = child(dps, "valores");
  const city = at(service, "trib", "tribMun");
  const federal = at(service, "trib", "tribFed");
  const reform = at(inf, "IBSCBS", "totCIBS");
  const iss = value(inf, "valores", "vISSQN");
  const withheld = ["2", "3"].includes(value(city, "tpRetISSQN") ?? "");
  const replaces = keyInfo(value(dps, "subst", "chSubstda") ?? "");
  const note: ServiceNote = {
    key: info.key,
    number: serviceNumberOf(value(inf, "nNFSe")) || info.number,
    issuedOn,
    month: monthOfText(value(dps, "dCompet")) ?? issuedOn.slice(0, 7),
    issuer: { ...(doc ? { doc } : {}), ...(name ? { name } : {}) },
    ...(recipient ? { recipient } : {}),
    others: [party(child(dps, "interm"))].flatMap((p) => (p ? [p] : [])),
    nature: clean(value(dps, "serv", "cServ", "xDescServ"), 200) || undefined,
    ...netOf(value(service, "vServPrest", "vServ"), value(service, "vDescCondIncond", "vDescIncond")),
    taxes: taxesOf({
      iss: withheld ? undefined : iss,
      issRet: withheld ? iss : undefined,
      inss: value(federal, "vRetCP"),
      irrf: value(federal, "vRetIRRF"),
      ...nationalContributions(federal),
      ibs: value(reform, "gIBS", "vIBSTot"),
      cbs: value(reform, "gCBS", "vCBS"),
    }),
    ...(replaces && replaces.key !== info.key ? { replaces: replaces.key } : {}),
  };
  return serviceNote(note, info.id);
}

const cityDoc = (node: XmlNode | undefined): string | undefined => {
  const id = find(node, "CpfCnpj") ?? find(node, "IdentificacaoPrestador") ?? find(node, "IdentificacaoTomador") ?? node;
  return cleanDoc(value(find(id, "Cnpj") ?? find(id, "Cpf")) ?? value(id));
};
const cityParty = (node: XmlNode | undefined): XmlParty | undefined => {
  const doc = cityDoc(node);
  const name = cleanName(value(child(node, "RazaoSocial")) ?? value(child(node, "NomeFantasia")));
  return doc || name ? { ...(doc ? { doc } : {}), ...(name ? { name } : {}) } : undefined;
};
/** "1" = sim no padrão ABRASF ("2" = não); São Paulo escreve "true". */
const isYes = (raw: string | undefined): boolean => raw === "1" || raw?.toLowerCase() === "true" || raw?.toLowerCase() === "sim";

const serviceNotesIn = once((wrapper) => wrapper.children.filter((c) => c.tag === "nfse").length);

/** Padrão ABRASF, usado por milhares de prefeituras em versões diferentes: a nota é o `InfNfse`, onde ele estiver. */
function readCityNote(node: XmlNode): XmlDoc | XmlRefusal | null {
  const inf = child(node.tag === "nfse" ? node : child(node, "Nfse"), "InfNfse");
  if (!inf) return null;
  const declaration = at(inf, "DeclaracaoPrestacaoServico", "InfDeclaracaoPrestacaoServico") ?? find(inf, "InfDeclaracaoPrestacaoServico");
  const issuedOn = dayOf(value(inf, "DataEmissao"));
  if (!issuedOn) return NO_SERVICE_DATE;
  const service = child(inf, "Servico") ?? child(declaration, "Servico");
  const values = child(service, "Valores") ?? service;
  const summary = child(inf, "ValoresNfse");
  const amount = (tag: string) => value(values, tag);
  const provider = cityParty(child(inf, "PrestadorServico"));
  const doc = provider?.doc ?? cityDoc(child(declaration, "Prestador"));
  const recipient = cityParty(child(inf, "TomadorServico") ?? child(declaration, "TomadorServico") ?? child(declaration, "Tomador"));
  const middleman = cityParty(child(inf, "IntermediarioServico") ?? child(declaration, "IntermediarioServico") ?? child(declaration, "Intermediario"));
  const iss = amount("ValorIss") ?? value(summary, "ValorIss");
  const withheld = isYes(amount("IssRetido") ?? value(service, "IssRetido"));
  // O cancelamento fica ao lado da nota, no embrulho dela; a tag vazia, que alguns sistemas mandam sempre, não vale.
  const alone = node.parent && serviceNotesIn(node.parent) === 1;
  const wrapper = node.tag !== "nfse" ? node : alone ? node.parent : undefined;
  const cancellation = child(wrapper, "NfseCancelamento");
  const refused = /^(false|0|nao|não)$/i.test(value(find(cancellation, "Sucesso")) ?? "");
  const replacement = child(wrapper, "NfseSubstituicao");
  const cancelledAt = refused ? undefined : momentOf(value(find(cancellation, "DataHora") ?? find(cancellation, "DataHoraCancelamento")));
  const number = serviceNumberOf(value(inf, "Numero"));
  const replacesNumber = serviceNumberOf(value(inf, "NfseSubstituida"));
  return serviceNote({
    number,
    issuedOn,
    month: monthOfText(value(inf, "Competencia") ?? value(declaration, "Competencia")) ?? issuedOn.slice(0, 7),
    issuer: { ...(doc ? { doc } : {}), ...(provider?.name ? { name: provider.name } : {}) },
    ...(recipient ? { recipient } : {}),
    ...(middleman ? { others: [middleman] } : {}),
    nature: clean(value(service, "Discriminacao"), 200) || undefined,
    ...netOf(amount("ValorServicos"), amount("DescontoIncondicionado")),
    taxes: taxesOf({
      iss: withheld ? undefined : iss,
      issRet: withheld ? (centsOf(amount("ValorIssRetido")) ? amount("ValorIssRetido") : iss) : undefined,
      inss: amount("ValorInss"),
      irrf: amount("ValorIr"),
      csll: amount("ValorCsll"),
      pisRet: amount("ValorPis"),
      cofinsRet: amount("ValorCofins"),
    }),
    cancelled: Boolean((cancellation?.children.length && !refused) || replacement?.children.length),
    ...(replacesNumber && replacesNumber !== number ? { replacesNumber } : {}),
    ...(cancelledAt ? { cancelledAt } : {}),
  });
}

/** Prefeitura de São Paulo: a mesma tag da NF-e (`NFe`), com outro conteúdo. */
function readSaoPauloNote(node: XmlNode): XmlDoc | XmlRefusal | null {
  const id = child(node, "ChaveNFe");
  if (!id) return null;
  const issuedOn = dayOf(value(node, "DataEmissaoNFe"));
  if (!issuedOn) return NO_SERVICE_DATE;
  const who = (doc: string, name?: string): XmlParty | undefined => {
    const d = cleanDoc(value(node, doc, "CNPJ") ?? value(node, doc, "CPF"));
    const n = name && cleanName(value(node, name));
    return d || n ? { ...(d ? { doc: d } : {}), ...(n ? { name: n } : {}) } : undefined;
  };
  const recipient = who("CPFCNPJTomador", "RazaoSocialTomador");
  const middleman = who("CPFCNPJIntermediario");
  const withheld = isYes(value(node, "ISSRetido"));
  // Aqui cada imposto tem o seu valor; sem o código (leiaute antigo), são retenções.
  const code = value(node, "RetencaoPisCofins");
  const retained = code === "0" ? [] : (lookup(WITHHELD, code) ?? WITHHELD["3"]);
  const reform = child(node, "RetornoComplementarIBSCBS");
  const national = keyInfo(value(id, "ChaveNotaNacional") ?? "");
  const cancelledAt = momentOf(value(node, "DataCancelamento"));
  const note: ServiceNote = {
    ...(national ? { key: national.key } : {}),
    number: serviceNumberOf(value(id, "NumeroNFe")),
    issuedOn,
    month: monthOfText(value(node, "DataFatoGeradorNFe")) ?? issuedOn.slice(0, 7),
    issuer: who("CPFCNPJPrestador", "RazaoSocialPrestador") ?? {},
    ...(recipient ? { recipient } : {}),
    ...(middleman ? { others: [middleman] } : {}),
    nature: clean(value(node, "Discriminacao"), 200) || undefined,
    total: centsOf(value(node, "ValorServicos")) ?? 0,
    taxes: taxesOf({
      [withheld ? "issRet" : "iss"]: value(node, "ValorISS"),
      inss: value(node, "ValorINSS"),
      irrf: value(node, "ValorIR"),
      csll: retained.includes("csll") ? value(node, "ValorCSLL") : undefined,
      [retained.includes("pis") ? "pisRet" : "pis"]: value(node, "ValorPIS"),
      [retained.includes("cofins") ? "cofinsRet" : "cofins"]: value(node, "ValorCOFINS"),
      ibs: value(reform, "ValorIBS"),
      cbs: value(reform, "ValorCBS"),
    }),
    cancelled: value(node, "StatusNFe") === "C",
    ...(cancelledAt ? { cancelledAt } : {}),
  };
  return serviceNote(note, national?.id);
}

// ---------------------------------------------------------------------------
// O que há no arquivo
// ---------------------------------------------------------------------------

type Reader = (node: XmlNode) => XmlDoc | XmlRefusal | null;

const READERS = new Map<string, Reader>();
const reads = (reader: Reader, ...tags: string[]) => tags.forEach((tag) => READERS.set(tag.toLowerCase(), reader));
const refuses = (refusal: XmlRefusal, ...tags: string[]) => reads(() => refusal, ...tags);
/** Formato conhecido e ainda fora da leitura. */
const notRead = (format: string, what: string, ...tags: string[]) => refuses({ reason: `Formato ainda não lido: ${format} (${what}).`, format }, ...tags);

reads((node) => readSaoPauloNote(node) ?? readDfe(node), "NFe");
reads(readDfe, "CTe", "CTeOS", "CTeSimp", "NF3e", "NFCom", "NFAg", "NFGas");
reads((node) => readNationalNote(node) ?? readCityNote(node), "NFSe");
reads(readCityNote, "CompNfse", "ComplNfse");
reads(readServiceEvent, "evento");
reads(readEvent, "procEvento", "procEventoNFe", "procEventoCTe", "procEventoNF3e", "procEventoNFCom", "procEventoNFAg", "procEventoNFGas", "procEventoMDFe");
reads(readVoid, "procInutNFe", "procInutCTe", "inutNFe", "inutCTe", "retInutNFe", "retInutCTe");
refuses({ reason: REQUEST_ONLY }, "eventoCTe", "eventoNF3e", "eventoNFCom", "eventoNFAg", "eventoNFGas", "eventoMDFe", "pedRegEvento");
refuses({ reason: "É só o resumo da nota, sem o XML completo.", aside: true }, "resNFe", "resCTe", "resEvento");
refuses({ reason: "É a resposta da Sefaz, sem a nota.", aside: true }, "protNFe", "protCTe", "protNF3e", "protNFCom", "retEvento", "retEnviNFe", "retConsReciNFe", "retConsSitNFe");
refuses({ reason: "É o pacote de distribuição da Sefaz, com as notas compactadas. Importe o XML de cada nota." }, "retDistDFeInt");
refuses({ reason: "É a declaração enviada à prefeitura (DPS), e não a nota de serviço." }, "DPS");
refuses({ reason: "É o recibo provisório (RPS), e não a nota de serviço." }, "Rps");
notRead("MDF-e", "manifesto de carga", "mdfeProc", "MDFe");
notRead("BP-e", "bilhete de passagem", "bpeProc", "BPe", "BPeTM", "BPeTA");
notRead("CF-e", "cupom do SAT", "CFe", "CFeCanc");
notRead("GTV-e", "transporte de valores", "GTVeProc", "GTVe");
notRead("DC-e", "declaração de conteúdo", "dceProc", "DCe");
notRead("NF-e ABI", "venda de imóvel", "NFeABI");

const isDoc = (found: XmlDoc | XmlRefusal): found is XmlDoc => "type" in found;

/**
 * Nome do formato que ninguém conhece, para a Intercert saber qual pedem. Vai para a auditoria: sai o que não é letra, e os
 * números, que podem ser o documento de alguém.
 */
const formatOf = (root: XmlNode): string => root.name.replace(/[^\w.-]|\d{3,}/g, "").slice(0, 40);

/** Quantas vezes o tamanho do arquivo os trechos separados podem somar: cada um repete só os `xmlns` de volta. */
const MAX_COPIES = 4;
const dfesIn = once((wrapper) => wrapper.children.filter((c) => DFE_FORMATS.has(c.tag)).length);

/**
 * Todos os documentos de um arquivo, na ordem em que aparecem. Um documento ruim não derruba os outros; um arquivo que não
 * é XML, ou que não tem nenhum, vira um motivo só.
 */
export function readFiscalXml(raw: string): XmlReading {
  const { root, source } = parseTree(raw);
  const found: { node: XmlNode; doc: XmlDoc }[] = [];
  const refused: XmlRefusal[] = [];
  let aside: XmlRefusal | undefined;
  const visit = (node: XmlNode): void => {
    const result = READERS.get(node.tag)?.(node) ?? null;
    if (result && isDoc(result)) return void found.push({ node, doc: result });
    if (result && !result.aside) return void (refused.some((r) => r.reason === result.reason) || refused.push(result));
    if (result) aside = { reason: result.reason };
    node.children.forEach(visit);
  };
  visit(root);
  if (!found.length && !refused.length) return { pieces: [], refused: [aside ?? { reason: "Não é um XML de nota fiscal conhecido.", format: formatOf(root) }] };
  if (found.length === 1 && !refused.length) return { pieces: [{ doc: found[0].doc }], refused };
  let room = source.length * MAX_COPIES;
  const pieces = found.map(({ node, doc }) => {
    // A nota e a autorização dela ficam lado a lado: o trecho é o do pai, se ele não tiver outra nota.
    const wrapper = node.parent && DFE_FORMATS.has(node.tag) && dfesIn(node.parent) === 1 ? node.parent : node;
    const piece = sourceOf(wrapper, source);
    // Milhares de `xmlns` em volta de milhares de notas fariam um arquivo pequeno virar gigabytes de memória.
    room -= piece.length;
    if (room < 0) throw new XmlProblem(TOO_BIG);
    return { doc, source: piece };
  });
  return { pieces, refused };
}

// ---------------------------------------------------------------------------
// O que só aparece ao abrir a nota
// ---------------------------------------------------------------------------

export interface XmlItem {
  code?: string;
  name: string;
  ncm?: string;
  cfop?: string;
  quantity?: string;
  unit?: string;
  /** Centavos. */
  total: number;
}

export interface XmlDetails {
  /** Até `MAX_ITEMS`. */
  items: XmlItem[];
  itemCount: number;
  /** Descrição do serviço, percurso do frete, observações. */
  texts: { label: string; text: string }[];
}

const MAX_ITEMS = 300;

/** Produtos, serviço e observações de uma nota já guardada: lidos do XML na hora de mostrar, sem ocupar a lista. */
export function readXmlDetails(raw: string): XmlDetails {
  const { root } = parseTree(raw);
  const inf = ["infNFe", "infCte", "infNF3e", "infNFCom", "infNFAg", "infNFGas", "infNFSe"].map((tag) => find(root, tag)).find(Boolean) ?? root;
  const products: XmlNode[] = [];
  const collect = (node: XmlNode): void => (node.tag === "prod" ? void products.push(node) : node.children.forEach(collect));
  collect(inf);
  // Cortado já aqui: o arquivo pode trazer milhões de algarismos num campo destes.
  const field = (node: XmlNode, max: number, ...tags: string[]) => clean(tags.map((tag) => value(node, tag)).find(Boolean), max) || undefined;
  const items = products.slice(0, MAX_ITEMS).map((product): XmlItem => {
    const quantity = field(product, 30, "qCom", "qFaturada", "qMed")?.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "").replace(".", ",");
    return {
      ...pick({ code: field(product, 60, "cProd"), ncm: field(product, 20, "NCM"), cfop: field(product, 10, "CFOP"), quantity, unit: field(product, 20, "uCom", "uMed") }),
      name: field(product, 300, "xProd") ?? "Sem descrição",
      total: centsOf(field(product, 30, "vProd", "vItem")) ?? 0,
    };
  });
  const route = ["Ini", "Fim"].map((end) => [`xMun${end}`, `UF${end}`].flatMap((tag) => clean(value(find(inf, tag)), 60) || []).join("/")).filter(Boolean);
  const texts = [
    { label: "Serviço", text: value(find(inf, "xDescServ")) ?? value(find(root, "Discriminacao")) },
    { label: "Percurso", text: route.join(" → ") },
    { label: "Observações", text: value(find(inf, "infCpl")) ?? value(at(inf, "compl", "xObs")) ?? value(find(inf, "xInfComp")) ?? value(find(root, "OutrasInformacoes")) },
  ];
  return { items, itemCount: products.length, texts: texts.flatMap(({ label, text }) => (text ? [{ label, text: clip(text.replace(/[^\S\n]+/g, " "), 4000) }] : [])) };
}

const pick = <T extends Record<string, string | undefined>>(fields: T): { [K in keyof T]?: string } => Object.fromEntries(Object.entries(fields).filter(([, v]) => v)) as { [K in keyof T]?: string };
