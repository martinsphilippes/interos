/**
 * Portal do Contador — clientes próprios do escritório ("Meus clientes", seção 8.1 da especificação). Puro.
 *
 * É a base de trabalho do contador (tarefas, documentos, monitoramento) e pertence ao ESCRITÓRIO: não é o cadastro
 * mestre da Intercert (`clients`), não vira lead e a equipe Intercert não a vê. Levar um cliente à Intercert é um ato
 * separado ("Indicar"), que cria o pedido de cadastro de sempre (`partner_requests`).
 *
 * As mesmas funções valem no navegador (revisão da planilha) e no servidor (que confere tudo de novo antes de gravar).
 */
import { isValidCnpjAny, isValidCpf } from "../documents";
import type { BaseEntity } from "../types";

export const TAX_REGIMES = ["simples", "mei", "presumido", "real", "isento", "pessoa_fisica"] as const;
export type TaxRegime = (typeof TAX_REGIMES)[number];

export const TAX_REGIME_LABELS: Record<TaxRegime, string> = {
  simples: "Simples Nacional",
  mei: "MEI",
  presumido: "Lucro Presumido",
  real: "Lucro Real",
  isento: "Imune ou isenta",
  pessoa_fisica: "Pessoa física",
};

/** Departamentos do escritório: das rotinas e dos responsáveis por cliente (TaskInter, seção 8.2). */
export const OFFICE_DEPARTMENTS = ["fiscal", "contabil", "pessoal", "societario", "financeiro", "outro"] as const;
export type OfficeDepartment = (typeof OFFICE_DEPARTMENTS)[number];
export const OFFICE_DEPARTMENT_LABELS: Record<OfficeDepartment, string> = {
  fiscal: "Fiscal",
  contabil: "Contábil",
  pessoal: "Departamento pessoal",
  societario: "Societário",
  financeiro: "Financeiro",
  outro: "Outro",
};

/** Etiquetas sugeridas antes de o escritório criar as dele (as rotinas prontas usam as duas primeiras). */
export const SUGGESTED_TAGS = ["Tem folha", "Tem retenções", "Presta serviço", "Comércio"] as const;
export const MAX_CLIENT_TAGS = 10;
export const MAX_TAG_LENGTH = 30;

export const OFFICE_CLIENT_STATUSES = ["ativo", "inativo"] as const;
export type OfficeClientStatus = (typeof OFFICE_CLIENT_STATUSES)[number];

/** Cliente do escritório. Id determinístico `<officeId>__<documento>`: um cadastro por documento em cada escritório. */
export interface OfficeClient extends BaseEntity {
  officeId: string;
  /** CPF (11 dígitos) ou CNPJ (14 posições, numérico ou alfanumérico), sem máscara. */
  document: string;
  tradeName: string;
  legalName?: string;
  taxRegime?: TaxRegime;
  contactName?: string;
  email?: string;
  phone?: string;
  city?: string;
  state?: string;
  /** Código do cliente no sistema contábil do escritório (Domínio, Alterdata…). */
  externalCode?: string;
  /** Etiquetas livres do escritório ("Tem folha"): separam quem entra em cada rotina. */
  tags?: string[];
  /** Quem cuida do cliente em cada departamento (id da pessoa): recebe as tarefas das rotinas. */
  owners?: Partial<Record<OfficeDepartment, string>>;
  status: OfficeClientStatus;
  source: "manual" | "importacao";
  /** Pedido de cadastro enviado à Intercert (indicação), quando houve. */
  referralRequestId?: string;
  referredAt?: string;
  updatedBy?: string;
}

export const OFFICE_CLIENT_FIELDS = ["document", "tradeName", "legalName", "taxRegime", "contactName", "email", "phone", "city", "state", "externalCode", "tags"] as const;
export type OfficeClientField = (typeof OFFICE_CLIENT_FIELDS)[number];
/** Linha como a pessoa digitou ou a planilha trouxe: tudo texto. */
export type OfficeClientDraft = Partial<Record<OfficeClientField, string>>;
export type OfficeClientData = Omit<Pick<OfficeClient, OfficeClientField>, "taxRegime"> & { taxRegime?: TaxRegime };

export const OFFICE_CLIENT_FIELD_LABELS: Record<OfficeClientField, string> = {
  document: "CPF ou CNPJ",
  tradeName: "Nome",
  legalName: "Razão social",
  taxRegime: "Regime tributário",
  contactName: "Contato",
  email: "E-mail",
  phone: "Telefone",
  city: "Cidade",
  state: "UF",
  externalCode: "Código no sistema contábil",
  tags: "Etiquetas",
};

const MAX_LENGTH: Record<OfficeClientField, number> = { document: 20, tradeName: 160, legalName: 200, taxRegime: 40, contactName: 120, email: 200, phone: 30, city: 80, state: 2, externalCode: 40, tags: 400 };

/** Clientes por importação e por escritório (a tela lê a base inteira; acima disso, rever a paginação no servidor). */
export const MAX_IMPORT_ROWS = 2000;
export const MAX_OFFICE_CLIENTS = 5000;

export const officeClientId = (officeId: string, document: string) => `${officeId}__${document}`;

/**
 * Documento sem máscara, se válido; senão null. A planilha costuma perder os zeros à esquerda do CPF/CNPJ (o Excel
 * trata como número): completa com zeros só quando o resultado tem os dígitos verificadores corretos.
 */
export function normalizeDocument(raw: string | undefined): string | null {
  const v = (raw ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (!v) return null;
  if (/[A-Z]/.test(v)) return isValidCnpjAny(v) ? v : null;
  if (v.length === 11 && isValidCpf(v)) return v;
  if (v.length === 14) return isValidCnpjAny(v) ? v : null;
  if (v.length >= 8 && v.length < 11 && isValidCpf(v.padStart(11, "0"))) return v.padStart(11, "0");
  if (v.length >= 11 && v.length < 14 && isValidCnpjAny(v.padStart(14, "0"))) return v.padStart(14, "0");
  return null;
}

/** Documento com máscara, inclusive o CNPJ com letras. */
export function formatAnyDocument(d: string): string {
  if (d.length === 11) return d.replace(/^(.{3})(.{3})(.{3})(.{2})$/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
  return d;
}

/** Texto comparável: sem acento, sem pontuação, minúsculo. */
export const plain = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** Regime escrito de qualquer jeito ("SN", "Lucro presumido", "Simples Nacional - ME"); undefined = não reconhecido. */
export function parseTaxRegime(raw: string): TaxRegime | undefined {
  const v = plain(raw);
  if (!v) return undefined;
  if (v.includes("mei") || v.includes("microempreendedor") || v.includes("simei")) return "mei";
  if (v === "sn" || v.includes("simples")) return "simples";
  if (v === "lp" || v.includes("presumido")) return "presumido";
  if (v === "lr" || v === "real" || v.includes("lucroreal")) return "real";
  if (v.includes("isent") || v.includes("imune")) return "isento";
  if (v === "pf" || v.includes("pessoafisica") || v.includes("autonomo")) return "pessoa_fisica";
  return undefined;
}

/** Etiquetas digitadas (separadas por vírgula, ponto e vírgula ou barra vertical), sem repetir "Tem folha" e "tem folha". */
export function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  return raw.split(/[,;|\n]/).flatMap((part) => {
    const tag = part.replace(/\s+/g, " ").trim();
    const key = plain(tag);
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [tag];
  });
}

export const hasTag = (c: { tags?: readonly string[] }, tag: string): boolean => (c.tags ?? []).some((t) => plain(t) === plain(tag));

/** Etiquetas em uso no escritório, em ordem alfabética. */
export function tagsInUse(clients: readonly { tags?: readonly string[] }[]): string[] {
  return parseTags(clients.flatMap((c) => c.tags ?? []).join(",")).sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export interface OfficeClientCheck {
  data?: OfficeClientData;
  errors: Partial<Record<OfficeClientField, string>>;
}

/** Confere e normaliza um cliente. Com erro, `data` não vem. */
export function checkOfficeClient(draft: OfficeClientDraft): OfficeClientCheck {
  const errors: OfficeClientCheck["errors"] = {};
  const text = (f: OfficeClientField): string | undefined => {
    const v = (draft[f] ?? "").replace(/\s+/g, " ").trim();
    if (v.length > MAX_LENGTH[f]) errors[f] = `${OFFICE_CLIENT_FIELD_LABELS[f]}: no máximo ${MAX_LENGTH[f]} caracteres`;
    return v || undefined;
  };
  const legalName = text("legalName");
  // Planilha só com a razão social: ela vira o nome.
  const tradeName = text("tradeName") ?? legalName?.slice(0, MAX_LENGTH.tradeName);
  if (!tradeName || tradeName.length < 2) errors.tradeName = "Informe o nome do cliente";
  const document = normalizeDocument(draft.document);
  if (!document) errors.document = (draft.document ?? "").trim() ? "CPF ou CNPJ inválido" : "Informe o CPF ou CNPJ";
  const email = text("email")?.toLowerCase();
  if (email && !/^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(email)) errors.email = "E-mail inválido (só um endereço)";
  const state = text("state")?.toUpperCase();
  if (state && !/^[A-Z]{2}$/.test(state)) errors.state = "UF inválida (ex.: CE)";
  const rawRegime = text("taxRegime");
  const taxRegime = rawRegime ? ((TAX_REGIMES as readonly string[]).includes(rawRegime) ? (rawRegime as TaxRegime) : parseTaxRegime(rawRegime)) : undefined;
  if (rawRegime && !taxRegime) errors.taxRegime = `Regime "${rawRegime}" não reconhecido`;
  const tags = parseTags(text("tags") ?? "");
  if (tags.length > MAX_CLIENT_TAGS) errors.tags = `No máximo ${MAX_CLIENT_TAGS} etiquetas por cliente`;
  else if (tags.some((t) => t.length > MAX_TAG_LENGTH)) errors.tags = `Etiqueta com mais de ${MAX_TAG_LENGTH} letras`;
  const rest = { contactName: text("contactName"), phone: text("phone"), city: text("city"), externalCode: text("externalCode") };
  if (Object.keys(errors).length || !document || !tradeName) return { errors };
  return { errors, data: { document, tradeName, legalName, taxRegime, email, state, ...rest, tags: tags.length ? tags : undefined } };
}

// ---------------------------------------------------------------------------
// Planilha
// ---------------------------------------------------------------------------

/** Nomes de coluna aceitos (já sem acento e pontuação), inclusive os dos relatórios dos sistemas contábeis. */
const HEADER_ALIASES: Record<OfficeClientField, readonly string[]> = {
  document: ["cpfoucnpj", "cpfcnpj", "cnpjcpf", "cnpj", "cpf", "documento", "inscricaofederal", "cgc", "cgccpf"],
  tradeName: ["nome", "nomefantasia", "fantasia", "cliente", "apelido", "nomedocliente"],
  legalName: ["razaosocial", "razao", "empresa", "nomeempresarial", "nomedaempresa"],
  taxRegime: ["regimetributario", "regime", "tributacao", "enquadramento", "regimefederal"],
  contactName: ["contato", "nomedocontato", "responsavel", "socio", "socioadministrador"],
  email: ["email", "emails", "emaildocontato", "correioeletronico"],
  phone: ["telefone", "fone", "celular", "whatsapp", "telefonecelular", "tel"],
  city: ["cidade", "municipio"],
  state: ["uf", "estado"],
  externalCode: ["codigonosistemacontabil", "codigo", "cod", "codigodaempresa", "codigodocliente", "codempresa"],
  tags: ["etiquetas", "etiqueta", "tags", "marcadores"],
};

export interface SheetReading {
  rows: { line: number; draft: OfficeClientDraft }[];
  recognized: OfficeClientField[];
  ignored: string[];
}

/** Lê a tabela (primeira linha com CPF/CNPJ no cabeçalho, entre as 15 primeiras). null = cabeçalho não encontrado. */
export function readClientTable(table: readonly (readonly string[])[]): SheetReading | null {
  const fieldOf = (header: string): OfficeClientField | undefined => {
    const h = plain(header);
    return h ? OFFICE_CLIENT_FIELDS.find((f) => HEADER_ALIASES[f].includes(h)) : undefined;
  };
  const headerIndex = table.slice(0, 15).findIndex((r) => r.some((c) => fieldOf(c) === "document") && r.some((c) => ["tradeName", "legalName"].includes(fieldOf(c) ?? "")));
  if (headerIndex < 0) return null;
  const columns = new Map<OfficeClientField, number>();
  const ignored: string[] = [];
  table[headerIndex].forEach((h, i) => {
    const f = fieldOf(h);
    if (f && !columns.has(f)) columns.set(f, i);
    else if (h.trim()) ignored.push(h.trim());
  });
  const rows = table.slice(headerIndex + 1).flatMap((r, i) => {
    const draft: OfficeClientDraft = {};
    for (const [f, c] of columns) {
      const v = (r[c] ?? "").trim();
      if (v) draft[f] = v;
    }
    return Object.keys(draft).length ? [{ line: headerIndex + i + 2, draft }] : [];
  });
  return { rows, recognized: [...columns.keys()], ignored };
}

export type ImportRowSituation = "novo" | "existente" | "repetido" | "erro";

export interface ReviewedRow {
  situation: ImportRowSituation;
  errors: OfficeClientCheck["errors"];
  data?: OfficeClientData;
}

/** Situação de cada linha: repetida dentro do arquivo (vale a primeira), já cadastrada no escritório, nova ou com erro. */
export function reviewImport(drafts: readonly OfficeClientDraft[], existing: ReadonlySet<string>): ReviewedRow[] {
  const seen = new Set<string>();
  return drafts.map((draft) => {
    const { data, errors } = checkOfficeClient(draft);
    if (!data) return { situation: "erro", errors };
    if (seen.has(data.document)) return { situation: "repetido", errors, data };
    seen.add(data.document);
    return { situation: existing.has(data.document) ? "existente" : "novo", errors, data };
  });
}

/** Filtro de regime: clientes em que falta informar o regime (não entram nas rotinas por regime). */
export const NO_REGIME = "sem";

/** Busca por nome, razão social, documento, código ou cidade; filtros por situação, regime e etiqueta. */
export function filterOfficeClients<T extends Pick<OfficeClient, "tradeName" | "legalName" | "document" | "externalCode" | "city" | "status" | "taxRegime" | "tags">>(
  rows: readonly T[],
  f: { q?: string; status?: OfficeClientStatus; regime?: TaxRegime | typeof NO_REGIME; tag?: string },
): T[] {
  const q = plain(f.q ?? "");
  return rows.filter((r) => (!f.status || r.status === f.status) && (!f.regime || (f.regime === NO_REGIME ? !r.taxRegime : r.taxRegime === f.regime)) && (!f.tag || hasTag(r, f.tag)) && (!q || [r.tradeName, r.legalName, r.document, r.externalCode, r.city].some((v) => v && plain(v).includes(q))));
}

/** Modelo da planilha (CSV com ponto e vírgula e BOM: abre direto no Excel em português). */
export function importTemplateCsv(): string {
  const header = OFFICE_CLIENT_FIELDS.map((f) => OFFICE_CLIENT_FIELD_LABELS[f]).join(";");
  const example = ["11.222.333/0001-81", "Padaria Exemplo", "Padaria Exemplo Ltda", "Simples Nacional", "Maria Silva", "maria@exemplo.com.br", "(88) 99999-0000", "Juazeiro do Norte", "CE", "101", "Tem folha, Presta serviço"].join(";");
  return `\uFEFF${header}\r\n${example}\r\n`;
}
