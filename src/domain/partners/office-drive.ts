/**
 * Portal do Contador — DriveInter (seção 8.4): os arquivos do escritório, organizados do mesmo jeito para todos os
 * clientes. Cada arquivo tem um cliente (ou é do próprio escritório), uma pasta e, quando se refere a um período, o mês.
 *
 * As pastas são as mesmas em todos os clientes: os departamentos e as que o escritório criar. É o que permite reconhecer
 * o lugar pelo nome do arquivo e mostrar de quem ainda falta documento no mês, o que uma árvore livre não permite.
 *
 * Puro: vale no navegador (antes de enviar) e no servidor (que confere tudo de novo).
 */
import { CLIENT_DOCUMENT_TYPES, isInlineClientDocumentType } from "../client-documents";
import { toInternationalDigits } from "../phone";
import { fileExtension, formatBytes } from "../stored-files";
import type { BaseEntity } from "../types";
import { addDays, addMonths, isDayKey, isMonthKey, monthOf } from "./bank-calendar";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS, plain, type OfficeDepartment } from "./office-clients";
import { MONTH_NAMES, brDate, competenceLabel, monthLabel } from "./office-tasks";
import { parsePayCode } from "./pay-code";

// ---------------------------------------------------------------------------
// Dados
// ---------------------------------------------------------------------------

/** Pasta criada pelo escritório. A reservada só aparece para o responsável. */
export interface DriveFolder {
  id: string;
  name: string;
  restricted?: boolean;
}

/** O espaço de cada escritório (id = escritório): pastas próprias e quanto está ocupado. */
export interface OfficeDrive extends BaseEntity {
  officeId: string;
  folders: DriveFolder[];
  /** Bytes e arquivos guardados, contando a lixeira e os envios em andamento. */
  usedBytes: number;
  files: number;
}

/**
 * enviando: partes chegando · ativo: conferido · conversa: arquivo de uma conversa do ConnectInter, que só aparece nela
 * até alguém guardá-lo aqui · lixeira: some das telas e pode voltar · apagando: o conteúdo está sendo apagado (o registro
 * sai junto; o que parar no meio, a limpeza diária termina).
 */
export type DriveFileStatus = "enviando" | "ativo" | "conversa" | "lixeira" | "apagando";
/** Onde está o conteúdo: no banco ou no armazenamento de arquivos. */
export type DriveStorage = "banco" | "objetos";

export interface DriveLogEntry {
  at: string;
  byName: string;
  text: string;
}

/** Lugar de um arquivo. O vazio é null (e não ausente) para poder ser consultado. */
export interface DrivePlace {
  /** Cliente do escritório (`OfficeClient.id`); null = do próprio escritório. */
  clientId: string | null;
  /** Departamento ou pasta do escritório. */
  folder: string;
  /** Período a que se refere: aaaa-mm, aaaa-Tn ou aaaa (como nas tarefas). null = documento permanente. */
  competence: string | null;
}

/** Como o arquivo aparece no app do cliente (AppInter, seção 8.5): vencimento da guia e o que o cliente fez com ela. */
export interface AppPublication {
  at: string;
  byName: string;
  /** Guia: dia do vencimento (aaaa-mm-dd), valor e o código para pagar (linha digitável ou Pix copia e cola). */
  dueDate?: string;
  amount?: number;
  payCode?: string;
  /** Primeira vez que alguém do cliente abriu. */
  seenAt?: string;
  seenByName?: string;
  paidAt?: string;
  paidByName?: string;
}
export type PaymentInfo = Pick<AppPublication, "dueDate" | "amount" | "payCode">;

export interface DriveFile extends BaseEntity, DrivePlace {
  officeId: string;
  name: string;
  /** Começos das palavras do nome e do período, sem acento: a busca usa o índice do banco. */
  terms: string[];
  /** Tipo definido pela extensão, nunca pelo navegador. */
  mimeType: string;
  size: number;
  sha256: string;
  /** CRC-32 do conteúdo, para montar o .zip sem ler o arquivo duas vezes. */
  crc32?: number;
  storage: DriveStorage;
  chunkSize: number;
  chunkCount: number;
  /** SHA-256 (hex) de cada parte recebida; "" = ainda não chegou. O conteúdo é guardado sob ele. */
  parts: string[];
  status: DriveFileStatus;
  /** Tarefa do TaskInter em que foi anexado. */
  taskId?: string;
  /** Está no app do cliente. Consulta por igualdade: ausente = não está. */
  inApp?: true;
  app?: AppPublication;
  /** O cliente mandou: pelo app (em resposta a um pedido ou numa solicitação, quando for o caso) ou pelo WhatsApp. */
  fromClient?: true;
  askId?: string;
  /** Solicitações em que foi anexado: quem vê uma delas o abre. */
  ticketIds?: string[];
  /**
   * Foi ao cliente pelo WhatsApp (ConnectInter, seção 8.9): a última vez. Se a mensagem falha, a marca sai. `unsure`: a Meta
   * não respondeu, e pode não ter chegado.
   */
  wa?: { at: string; byName: string; messageId: string; unsure?: true };
  uploadedById: string;
  uploadedByName: string;
  completedAt?: string;
  /** Mês do envio (aaaa-mm): a lista sem filtro lê só os últimos meses. */
  sentMonth: string;
  trashedAt?: string;
  trashedByName?: string;
  /** Dia em que sai da lixeira para sempre (aaaa-mm-dd). */
  purgeOn?: string;
  log: DriveLogEntry[];
}

/** Uma parte do conteúdo guardada no banco. */
export interface DriveFilePart extends BaseEntity {
  fileId: string;
  contentBase64: string;
}

/** Link para alguém de fora baixar alguns arquivos. Id = sha256 do token; o token só aparece ao criar. */
export interface DriveShare extends BaseEntity {
  officeId: string;
  title: string;
  /** Cliente, quando todos os arquivos são do mesmo. */
  clientId?: string;
  fileIds: string[];
  /** Tem arquivo de pasta reservada: só o responsável vê o link na tela. */
  restricted?: boolean;
  /** Último dia em que o link funciona (aaaa-mm-dd). */
  expiresOn: string;
  revokedAt?: string;
  revokedByName?: string;
  /** Arquivos abertos ou baixados pelo link. */
  opens: number;
  lastOpenAt?: string;
  createdByName: string;
}

// ---------------------------------------------------------------------------
// Limites e espaço
// ---------------------------------------------------------------------------

const GB = 1024 ** 3;
export const DRIVE_FILE_MAX_BYTES = 100 * 1024 * 1024;
/** Arquivos enviados de uma vez: a pasta com as guias do mês inteira. */
export const DRIVE_MAX_BATCH = 1000;
/** Arquivos por ação em lote, por link e por .zip. */
export const DRIVE_MAX_SELECTION = 100;
/** Um .zip precisa descer em 5 minutos (limite da Vercel): dá certo a partir de 8 Mbps. */
export const DRIVE_ZIP_MAX_BYTES = 300 * 1024 * 1024;
export const MAX_DRIVE_FOLDERS = 30;
export const DRIVE_TRASH_DAYS = 30;
const MAX_LOG = 30;

/** Espaço por escritório com o armazenamento de arquivos ligado; a Intercert ajusta em cada um. */
export const DRIVE_DEFAULT_QUOTA_GB = 20;
export const DRIVE_MAX_QUOTA_GB = 2000;
/** Sem ele, os arquivos ficam no banco, que é caro e de todos: dá para experimentar, não para trabalhar. */
export const DRIVE_TRIAL_OFFICE_BYTES = 200 * 1024 * 1024;
export const DRIVE_TRIAL_TOTAL_BYTES = GB;

export const driveQuota = (storage: DriveStorage, quotaGb: number | undefined): number => (storage === "banco" ? DRIVE_TRIAL_OFFICE_BYTES : (quotaGb ?? DRIVE_DEFAULT_QUOTA_GB) * GB);

/** O que impede guardar mais um arquivo (null = cabe). */
export function quotaProblem(usedBytes: number, size: number, quota: number): string | null {
  if (usedBytes + size <= quota) return null;
  return `O espaço do escritório acabou: ${formatBytes(usedBytes)} de ${formatBytes(quota)} em uso. Esvazie a lixeira ou peça mais espaço à Intercert.`;
}

// ---------------------------------------------------------------------------
// Tipos aceitos
// ---------------------------------------------------------------------------

const BINARY = "application/octet-stream";
/**
 * Extensão → tipo servido. Os do cadastro de documentos mais os do dia a dia do contador (extrato, declaração, remessa e
 * retorno). Sem HTML, SVG ou programa: nada do que é servido roda no navegador.
 */
export const DRIVE_TYPES: Readonly<Record<string, string>> = {
  ...CLIENT_DOCUMENT_TYPES,
  tif: "image/tiff",
  tiff: "image/tiff",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  xlsb: "application/vnd.ms-excel.sheet.binary.macroEnabled.12",
  ofx: "application/x-ofx",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  dec: BINARY,
  rec: BINARY,
  dbk: BINARY,
  ret: BINARY,
  rem: BINARY,
};

/** Para o `accept` do seletor de arquivos. */
export const DRIVE_ACCEPT = Object.keys(DRIVE_TYPES)
  .map((ext) => `.${ext}`)
  .join(",");

export const driveMimeType = (name: string): string | null => DRIVE_TYPES[fileExtension(name)] ?? null;
/** O navegador mostra (Abrir); os demais só baixam. */
export const opensInBrowser = isInlineClientDocumentType;

/** Extensão para um arquivo sem extensão, pelo tipo que o navegador informou (ex.: print colado). */
export function driveExtensionFor(mimeType: string): string | null {
  if (!mimeType || mimeType === BINARY) return null;
  if (mimeType === "image/jpeg") return "jpg";
  return Object.entries(DRIVE_TYPES).find(([, type]) => type === mimeType)?.[0] ?? null;
}

/** O que impede enviar o arquivo (null = pode). */
export function driveFileProblem(file: { name: string; size: number }): string | null {
  const ext = fileExtension(file.name);
  if (ext === "pfx" || ext === "p12") return "Certificado digital não é guardado aqui: quem tem o arquivo e a senha assina no lugar do cliente.";
  if (!driveMimeType(file.name)) return `${ext ? `Arquivos .${ext}` : "Arquivos sem extensão"} não são aceitos.`;
  if (!Number.isFinite(file.size) || file.size <= 0) return "O arquivo está vazio.";
  if (file.size > DRIVE_FILE_MAX_BYTES) return `O arquivo tem ${formatBytes(file.size)}; o limite é ${formatBytes(DRIVE_FILE_MAX_BYTES)}.`;
  return null;
}

// ---------------------------------------------------------------------------
// Pastas
// ---------------------------------------------------------------------------

/** Arquivo sem cliente: o rótulo e o valor dele nos filtros e seletores (no arquivo, `clientId` é null). */
export const OFFICE_OWN_LABEL = "Do escritório";
export const OFFICE_OWN = "escritorio";
/** Onde fica o que não é de nenhum departamento. */
export const GENERAL_FOLDER: OfficeDepartment = "outro";
const DEPARTMENT_FOLDER_LABELS: Record<OfficeDepartment, string> = { ...OFFICE_DEPARTMENT_LABELS, pessoal: "Pessoal", outro: "Geral" };

export interface FolderOption {
  key: string;
  label: string;
  restricted?: boolean;
}

/** Pastas do escritório na ordem da tela. As reservadas só entram para quem pode vê-las. */
export function folderOptions(own: readonly DriveFolder[], seesRestricted: boolean): FolderOption[] {
  const mine = own.filter((f) => seesRestricted || !f.restricted).map((f) => ({ key: f.id, label: f.name, restricted: f.restricted }));
  return [...OFFICE_DEPARTMENTS.map((key) => ({ key, label: DEPARTMENT_FOLDER_LABELS[key] })), ...mine.sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))];
}

export const isDepartment = (folder: string): folder is OfficeDepartment => (OFFICE_DEPARTMENTS as readonly string[]).includes(folder);
export const folderLabel = (key: string, own: readonly DriveFolder[]): string => (isDepartment(key) ? DEPARTMENT_FOLDER_LABELS[key] : (own.find((f) => f.id === key)?.name ?? "Pasta excluída"));
export const hiddenFolders = (own: readonly DriveFolder[], seesRestricted: boolean): string[] => (seesRestricted ? [] : own.filter((f) => f.restricted).map((f) => f.id));
export const reservedFolders = (own: readonly DriveFolder[]): ReadonlySet<string> => new Set(hiddenFolders(own, false));

/** Confere o nome de uma pasta nova ou renomeada; devolve o nome limpo. */
export function checkFolderName(raw: string, own: readonly DriveFolder[], id?: string): { name: string } | { error: string } {
  const name = raw.replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 40) return { error: "O nome da pasta precisa ter de 2 a 40 letras." };
  const taken = [...Object.values(DEPARTMENT_FOLDER_LABELS), ...own.filter((f) => f.id !== id).map((f) => f.name)];
  if (taken.some((t) => plain(t) === plain(name))) return { error: `Já existe a pasta "${name}".` };
  return { name };
}

/** aaaa-mm, aaaa-Tn ou aaaa. */
export const isDriveCompetence = (v: string): boolean => isMonthKey(v) || /^\d{4}(-T[1-4])?$/.test(v);

// ---------------------------------------------------------------------------
// Nome e busca
// ---------------------------------------------------------------------------

/** Palavras sem acento; letra e número colados contam separados ("DAS112026" = das 112026). */
export const wordsOf = (v: string): string[] =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[a-z](?=\d)|\d(?=[a-z])/g, "$& ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const MAX_TERM = 12;
const MAX_TERMS = 200;

/** Começos das palavras do nome e do período: "pad", "pada"… A busca acha enquanto a pessoa digita. */
export function searchTerms(name: string, competence?: string | null): string[] {
  const month = competence && isMonthKey(competence) ? [competence.slice(5, 7), competence.slice(0, 4), `${competence.slice(5, 7)}${competence.slice(0, 4)}`, MONTH_NAMES[Number(competence.slice(5, 7)) - 1]] : [competence?.slice(0, 4) ?? ""];
  const out = new Set<string>();
  for (const word of wordsOf([name, ...month].join(" "))) for (let n = Math.min(2, word.length); n <= Math.min(word.length, MAX_TERM); n++) out.add(word.slice(0, n));
  return [...out].slice(0, MAX_TERMS);
}

export interface SearchQuery {
  clientId?: string;
  terms: string[];
}

/** Clientes consultados quando a busca traz o nome deles. */
const MAX_SEARCH_CLIENTS = 5;

/**
 * Consultas que respondem à busca. "padaria das": pelo nome do arquivo com as duas palavras e, como "padaria" é nome de
 * cliente, os arquivos desse cliente com "das".
 */
export function searchPlan(q: string, clients: readonly { id: string; name: string; legalName?: string; document?: string }[]): SearchQuery[] {
  const words = [...new Set(wordsOf(q).map((w) => w.slice(0, MAX_TERM)))].slice(0, 6);
  if (!words.length) return [];
  const digits = q.replace(/\D/g, "");
  const hits = clients.flatMap((c) => {
    if (c.document && digits.length >= 8 && c.document.startsWith(digits)) return [{ id: c.id, own: words }];
    const names = wordsOf(`${c.name} ${c.legalName ?? ""}`);
    const own = words.filter((w) => names.some((n) => n.startsWith(w)));
    return own.length ? [{ id: c.id, own }] : [];
  });
  const best = Math.max(0, ...hits.map((h) => h.own.length));
  const ofClients = hits.filter((h) => h.own.length === best).slice(0, MAX_SEARCH_CLIENTS);
  return [{ terms: words }, ...ofClients.map((h) => ({ clientId: h.id, terms: words.filter((w) => !h.own.includes(w)) }))];
}

/** Nome livre na pasta: "DAS.pdf" vira "DAS (2).pdf" quando já existe. */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  const ext = fileExtension(name);
  const stem = ext ? name.slice(0, -(ext.length + 1)) : name;
  for (let n = 2; ; n++) {
    const next = `${stem} (${n})${ext ? `.${ext}` : ""}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** Nome digitado ao renomear: a extensão original fica, para o arquivo continuar abrindo. */
export function renamed(current: string, typed: string): string {
  const ext = fileExtension(current);
  const clean = typed.trim();
  return !ext || fileExtension(clean) === ext ? clean : `${clean}.${ext}`;
}

// ---------------------------------------------------------------------------
// Reconhecer o lugar pelo nome do arquivo
// ---------------------------------------------------------------------------

export interface DriveClient {
  id: string;
  name: string;
  legalName?: string;
  document: string;
  externalCode?: string;
}

export type ClientEvidence = "documento" | "nome" | "codigo";
export interface PlaceGuess {
  client?: { id: string; by: ClientEvidence };
  folder?: string;
  competence?: string;
}

/** Chave de acesso de nota ou conhecimento (44 números): traz o ano e o mês da emissão. */
const ACCESS_KEY = /(?<!\d)\d{2}(\d{2})(0[1-9]|1[0-2])\d{38}(?!\d)/;
const SEP = "[-._ ]?";
const MONTH_YEAR = new RegExp(`(?<![\\d]|\\d[-._])(0?[1-9]|1[0-2])${SEP}(20\\d{2})(?!\\d)`);
const YEAR_MONTH = new RegExp(`(?<!\\d)(20\\d{2})${SEP}(0[1-9]|1[0-2])(?!\\d|[-._]\\d)`);
const SHORT_YEAR = /(?<!\d|\d[-._])(0?[1-9]|1[0-2])[-._](\d{2})(?!\d|[-._]\d)/;
const QUARTER = /(?<!\d)([1-4])\s*[ºo°]?\s*(?:t|tri|trim|trimestre)[-._ ]*(?:de )?(20\d{2})(?!\d)/i;
/** 20-12-2026, 20.12.26, 20122026, 2026-12-20 e 20261220 (grupos: mês e ano, mês e ano, ano e mês). */
const FULL_DATE = /(?<!\d)(?:\d{1,2}[-._](\d{1,2})[-._]((?:20)?\d{2})|\d{2}(\d{2})(20\d{2})|(20\d{2})[-._]?(0[1-9]|1[0-2])[-._]?(?:0[1-9]|[12]\d|3[01]))(?!\d)/g;
const MONTH_WORDS = MONTH_NAMES.map((m) => wordsOf(m)[0]);

interface Found {
  value: string;
  /** Começa o nome do arquivo: o número inicial é a data, não o código do cliente. */
  leads: boolean;
}

/** Período escrito no nome. Uma data completa sozinha não conta: costuma ser o vencimento ou o pagamento. */
function competenceIn(stem: string, today: string): Found | null {
  const thisYear = Number(today.slice(0, 4));
  const ok = (year: number) => year >= 2000 && year <= thisYear + 1;
  const found = (m: RegExpExecArray, year: number, rest: string): Found | null => (ok(year) ? { value: `${year}-${rest}`, leads: m.index === 0 } : null);
  const two = (v: string) => v.padStart(2, "0");
  const key = ACCESS_KEY.exec(stem);
  if (key) return found(key, 2000 + Number(key[1]), key[2]);
  const months: string[] = [];
  const text = stem.replace(FULL_DATE, (date: string, m1?: string, y1?: string, m2?: string, y2?: string, y3?: string, m3?: string) => {
    months.push(`${(y1 ?? y2 ?? y3 ?? "").padStart(4, "20")}-${two(m1 ?? m2 ?? m3 ?? "")}`);
    return "#".repeat(date.length);
  });
  // "Extrato 01-11-2026 a 30-11-2026": as duas datas do mesmo mês são o período.
  if (months.length > 1 && months.every((m) => m === months[0]) && isMonthKey(months[0]) && ok(Number(months[0].slice(0, 4)))) return { value: months[0], leads: false };
  const quarter = QUARTER.exec(text);
  if (quarter) return found(quarter, Number(quarter[2]), `T${quarter[1]}`);
  const my = MONTH_YEAR.exec(text);
  if (my) return found(my, Number(my[2]), two(my[1]));
  const ym = YEAR_MONTH.exec(text);
  if (ym) return found(ym, Number(ym[1]), ym[2]);
  // Mês por extenso: "nov-26", "Novembro de 2026" ou só "novembro" (o último que passou).
  const words = wordsOf(text);
  for (let i = 0; i < words.length; i++) {
    const month = MONTH_WORDS.findIndex((m) => m === words[i] || m.slice(0, 3) === words[i]) + 1;
    if (!month) continue;
    const next = words[i + 1] === "de" ? words[i + 2] : words[i + 1];
    const year = /^20\d{2}$/.test(next ?? "") ? Number(next) : /^\d{2}$/.test(next ?? "") && Math.abs(2000 + Number(next) - thisYear) <= 3 ? 2000 + Number(next) : 0;
    if (year) return ok(year) ? { value: `${year}-${two(String(month))}`, leads: false } : null;
    // Sem o ano, só o nome inteiro: "mar" e "set" são palavras comuns, e "Marco" é nome de gente.
    const full = MONTH_NAMES[month - 1];
    if (words[i].length > 3 && new RegExp(`(?<!\\p{L})${full}(?!\\p{L})`, "iu").test(text.normalize("NFC"))) {
      const candidate = `${thisYear}-${two(String(month))}`;
      return { value: candidate <= monthOf(today) ? candidate : `${thisYear - 1}-${two(String(month))}`, leads: false };
    }
  }
  const short = SHORT_YEAR.exec(text);
  if (short && Math.abs(2000 + Number(short[2]) - thisYear) <= 2) return found(short, 2000 + Number(short[2]), two(short[1]));
  const year = /(?<!\d)(20\d{2})(?!\d)/.exec(text);
  return year && ok(Number(year[1])) ? { value: year[1], leads: year.index === 0 } : null;
}

/** Palavras que dizem a pasta, na ordem em que valem: "Recibo de férias" é do pessoal, não do financeiro. */
const FOLDER_WORDS: readonly [OfficeDepartment, readonly string[]][] = [
  ["societario", ["contrato social", "alteracao contratual", "cartao cnpj", "alvara", "certidao", "certidoes", "cnd", "crf", "procuracao", "estatuto", "ata", "inscricao estadual", "inscricao municipal", "junta comercial", "distrato", "licenca de funcionamento"]],
  ["pessoal", ["folha", "holerite", "holerites", "contracheque", "fgts", "gfip", "sefip", "esocial", "ferias", "rescisao", "trct", "admissao", "ponto", "inss", "gps", "caged", "rais", "pro labore", "prolabore", "13 salario", "decimo terceiro", "ctps", "aso", "vale transporte"]],
  ["fiscal", ["das", "pgdas", "simples nacional", "darf", "icms", "iss", "issqn", "ipi", "pis", "cofins", "irpj", "csll", "cbs", "ibs", "nf", "nfe", "nfse", "nfce", "cte", "nota fiscal", "notas fiscais", "sped", "efd", "gia", "dctf", "dctfweb", "reinf", "gnre", "dae", "defis", "dasn", "destda", "sintegra", "irpf", "dirpf"]],
  ["contabil", ["balancete", "balanco", "dre", "livro razao", "livro diario", "ecd", "ecf", "extrato", "extratos", "conciliacao", "demonstracoes contabeis", "lalur"]],
  ["financeiro", ["honorarios", "honorario", "boleto", "fatura", "recibo", "comprovante", "cobranca"]],
];
const FOLDER_BY_EXTENSION: Readonly<Record<string, OfficeDepartment>> = { xml: "fiscal", ofx: "contabil", ret: "financeiro", rem: "financeiro" };

/** Singular aproximado: "Certidões" e "Certidão" são a mesma pasta. */
const PLURALS: readonly [RegExp, string][] = [[/oes$/, "ao"], [/ais$/, "al"], [/eis$/, "el"], [/ns$/, "m"], [/(?<=[rz])es$/, ""], [/s$/, ""]];
const singular = (word: string) => {
  const rule = PLURALS.find(([ending]) => ending.test(word));
  return rule ? word.replace(...rule) : word;
};
/** Palavras de uma pasta própria ou de um arquivo, comparáveis. "Contrato social" vale como uma só: não é "um contrato". */
const folderWords = (v: string) => wordsOf(v).map(singular).join(" ").replace("contrato social", "contrato-social").split(" ");
const phrase = (words: readonly string[]) => ` ${words.join(" ")} `;

/**
 * O nome fala do DAS? "das" também é preposição ("Relatório das vendas"). Vale abrindo o nome e em maiúsculas no meio de
 * minúsculas; com o nome todo em maiúsculas, só depois de "guia" e antes do mês, de um número ou do fim: "RELATORIO DAS
 * VENDAS" não é a guia, "RECIBO DAS 11-2026" é.
 */
export function namesDas(stem: string): boolean {
  const words = wordsOf(stem);
  if (words[0] === "das") return true;
  if (/\p{Ll}/u.test(stem)) return /(?<!\p{Lu})DAS(?!\p{Lu})/u.test(stem);
  const closes = (next: string | undefined) => next === undefined || /^\d/.test(next) || MONTH_WORDS.some((m) => m === next || m.slice(0, 3) === next);
  return words.some((w, i) => w === "das" && (words[i - 1] === "guia" || closes(words[i + 1])));
}

function folderIn(stem: string, extension: string, own: readonly DriveFolder[]): string | undefined {
  const words = wordsOf(stem);
  const text = phrase(words);
  const singulars = new Set(folderWords(stem));
  const mine = own.filter((f) => folderWords(f.name).every((w) => singulars.has(w))).sort((a, b) => b.name.length - a.name.length)[0];
  if (mine) return mine.id;
  const isDas = namesDas(stem);
  for (const [folder, list] of FOLDER_WORDS) if (list.some((w) => (w !== "das" || isDas) && text.includes(` ${w} `))) return folder;
  return ACCESS_KEY.test(stem) ? "fiscal" : FOLDER_BY_EXTENSION[extension];
}

/** Número que abre o nome e conta alguma coisa, sem ser o código do cliente: "2ª via", "13 salário", "3 tri". */
const COUNTED = /^\d{1,2}(?:[ºª°]|[-._ ]{0,3}[ao]?[-._ ]{0,3}(?:vias?|sal[aá]rio|parcela|quota|cota|tri|trim|trimestre|quinzena|semana)(?!\p{L}))/iu;

/** Não distinguem um cliente de outro: ficam fora da comparação de nomes. */
const COMPANY_WORDS = new Set(["ltda", "me", "epp", "eireli", "mei", "sa", "cia", "de", "da", "do", "das", "dos", "e"]);
const nameWords = (v: string) => wordsOf(v.replace(/\bs[./ ]?a\.?$/i, "")).filter((w) => !COMPANY_WORDS.has(w));

/** O que costuma vir ao lado do nome do cliente num arquivo, sem ser nome de ninguém. */
const FILE_WORDS = [
  ...FOLDER_WORDS.flatMap(([, list]) => list),
  ...MONTH_NAMES.flatMap((m) => [m, m.slice(0, 3)]),
  ...["guia", "pagamento", "recolhimento", "relatorio", "resumo", "faturamento", "declaracao", "informe", "rendimentos", "contrato", "documento", "planilha", "parcela", "parcelamento", "via", "ref", "referente", "competencia", "mes", "venc", "vencimento", "matriz", "filial", "empresa", "cliente"],
];
/** Comparável, com um espaço em cada ponta. */
const besideName = (v: string) => phrase(nameWords(v).map(singular));

/** Um começo do nome de um cliente. */
interface NameStart {
  words: string;
  score: number;
  whole: boolean;
  /** Vale com qualquer coisa ao lado: o nome inteiro, de duas palavras ou mais. */
  sure: boolean;
  /** A palavra do nome que vem depois. */
  next?: string;
}
/** Do nome inteiro às duas primeiras palavras, sem os curtos demais para dizer de quem é. */
const startsOf = (name: string[]): NameStart[] =>
  name.flatMap((_, i) => {
    const n = name.length - i;
    const [start, whole] = [name.slice(0, n), i === 0];
    const letters = start.join("").length;
    if (letters < (whole ? 4 : 8) || (!whole && n < 2)) return [];
    return [{ words: phrase(start), score: letters * 2 + Number(whole), whole, sure: whole && n > 1, next: name[n] }];
  });
const byScore = (a: NameStart, b: NameStart) => b.score - a.score;

interface PreparedClient {
  id: string;
  document: string;
  code: string;
  names: NameStart[][];
}
const codeKey = (v: string) => plain(v).replace(/^0+(?=.)/, "");

/**
 * Reconhece cliente, pasta e período pelo nome do arquivo. Prepara os clientes uma vez e responde a um lote inteiro. Na
 * dúvida entre dois clientes, não escolhe: arquivo no cliente errado é pior que arquivo sem cliente.
 */
export function placeGuesser(clients: readonly DriveClient[], own: readonly DriveFolder[], today: string): (fileName: string) => PlaceGuess {
  const known = [...FILE_WORDS, ...own.map((f) => f.name)].map(besideName).filter((w) => w.trim());
  const prepared: PreparedClient[] = clients.map((c) => ({ id: c.id, document: c.document, code: codeKey(c.externalCode ?? ""), names: [c.name, c.legalName ?? ""].map((n) => startsOf(nameWords(n))) }));

  const byDocument = (stem: string): string | undefined => {
    const text = plain(stem).toUpperCase();
    const company = prepared.filter((c) => c.document.length === 14 && text.includes(c.document));
    if (company.length === 1) return company[0].id;
    const cpfs = new Set((stem.match(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g) ?? []).map((v) => v.replace(/\D/g, "")));
    return prepared.find((c) => c.document.length === 11 && cpfs.has(c.document))?.id;
  };

  /**
   * O nome está sozinho no arquivo, ou a palavra ao lado diz que é de outra empresa? "Mercadinho Boa Vista" não é o
   * "Mercadinho Boa Praça", nem "Clínica Santa Maria" a "Santa Maria Modas". A palavra do cliente que falta pode vir
   * cortada ("ROCHA FILHOS TRANSP").
   */
  const alone = (text: string, { words, next = "" }: NameStart): boolean => {
    const at = text.indexOf(words);
    const [before, after] = [text.slice(0, at), text.slice(at + words.length)].map(besideName);
    const cut = after.split(" ")[1];
    return (!before.trim() || /\d $/.test(before) || known.some((w) => before.endsWith(w))) && (!cut || /^\d/.test(cut) || next.startsWith(cut) || known.some((w) => after.startsWith(w)));
  };

  /**
   * Quem tem mais do nome no arquivo, a partir das duas primeiras palavras. "FOLHA ROCHA E FILHOS" é da "Rocha e Filhos
   * Transportes", e não da "Rocha". Um pedaço de nome não vence o nome inteiro de outro cliente: aí é dúvida. Pedaço, ou
   * nome de uma palavra só, precisa estar sozinho.
   */
  const byName = (stem: string): { id: string; whole: boolean } | undefined => {
    const text = phrase(nameWords(stem));
    const hits = prepared.flatMap(({ id, names }) => {
      const [found] = names.flatMap((starts) => starts.find((s) => text.includes(s.words)) ?? []).sort(byScore);
      return found ? [{ id, ...found }] : [];
    });
    const top = hits.reduce((most, h) => Math.max(most, h.score), 0);
    const [best, tie] = hits.filter((h) => h.score === top);
    if (!best || tie || !(best.sure || alone(text, best))) return undefined;
    return !best.whole && hits.some((h) => h.whole && !best.words.includes(h.words)) ? undefined : best;
  };

  const byCode = (stem: string): string | undefined => {
    const text = stem.trim();
    if (text.search(FULL_DATE) === 0 || COUNTED.test(text)) return undefined;
    const first = codeKey(text.split(/[\s_\-.]+/)[0] ?? "");
    const hits = first ? prepared.filter((c) => c.code === first) : [];
    return hits.length === 1 ? hits[0].id : undefined;
  };

  return (fileName) => {
    const extension = fileExtension(fileName);
    const stem = extension ? fileName.slice(0, -(extension.length + 1)) : fileName;
    const period = competenceIn(stem, today);
    const document = byDocument(stem);
    const name = document ? undefined : byName(stem);
    const code = document || name?.whole || period?.leads ? undefined : byCode(stem);
    const client: PlaceGuess["client"] = document ? { id: document, by: "documento" } : name?.whole ? { id: name.id, by: "nome" } : code ? { id: code, by: "codigo" } : name ? { id: name.id, by: "nome" } : undefined;
    return { client, folder: folderIn(stem, extension, own), competence: period?.value };
  };
}

export const EVIDENCE_LABELS: Record<ClientEvidence, string> = { documento: "pelo CNPJ ou CPF", nome: "pelo nome", codigo: "pelo código" };

// ---------------------------------------------------------------------------
// Mudanças
// ---------------------------------------------------------------------------

export type FileChange =
  | { kind: "renomear"; name: string }
  /** Só o que vier muda. */
  | ({ kind: "mover" } & Partial<DrivePlace>)
  | { kind: "excluir" }
  | { kind: "restaurar" }
  /** Põe no app do cliente (ou corrige o vencimento, o valor ou o código do que já está lá). */
  | ({ kind: "publicar" } & PaymentInfo)
  | { kind: "despublicar" };

/** O que está errado nos dados de pagamento da guia (null = certo). */
export function paymentProblem({ dueDate, amount, payCode }: PaymentInfo): string | null {
  if (dueDate !== undefined && !isDayKey(dueDate)) return "Vencimento inválido.";
  if (amount !== undefined && (!Number.isFinite(amount) || amount <= 0 || amount > 1e9)) return "Valor inválido.";
  if ((amount !== undefined || payCode !== undefined) && !dueDate) return "Informe o vencimento da guia.";
  return payCode === undefined || parsePayCode(payCode) ? null : "O código para pagar não confere. Copie de novo ou deixe em branco.";
}

export interface FileChangeContext {
  at: string;
  today: string;
  byName: string;
  folders: readonly DriveFolder[];
  /** Nome do cliente, para o histórico. */
  clientName: (id: string) => string;
}

export const samePlace = (a: DrivePlace, b: DrivePlace): boolean => a.clientId === b.clientId && a.folder === b.folder && a.competence === b.competence;
export const placeLabel = (p: DrivePlace, folders: readonly DriveFolder[], clientName: (id: string) => string): string =>
  [p.clientId ? clientName(p.clientId) : OFFICE_OWN_LABEL, folderLabel(p.folder, folders), competenceLabel(p.competence ?? undefined)].filter(Boolean).join(" · ");

export const withLog = (log: readonly DriveLogEntry[], entry: DriveLogEntry): DriveLogEntry[] => [...log, entry].slice(-MAX_LOG);

/** Arquivo depois da mudança, com o histórico. O nome repetido na pasta é resolvido por quem grava. */
export function changeFile(file: DriveFile, change: FileChange, ctx: FileChangeContext): { file: DriveFile } | { error: string } {
  const next = (patch: Partial<DriveFile>, text: string) => {
    const merged = { ...file, ...patch };
    return { file: { ...merged, terms: searchTerms(merged.name, merged.competence), log: withLog(file.log, { at: ctx.at, byName: ctx.byName, text }) } };
  };
  if (change.kind === "restaurar") {
    if (file.status !== "lixeira") return { error: "O arquivo não está na lixeira." };
    // A pasta pode ter sido excluída enquanto ele estava na lixeira.
    const folder = isDepartment(file.folder) || ctx.folders.some((f) => f.id === file.folder) ? file.folder : GENERAL_FOLDER;
    return next({ status: "ativo", folder, trashedAt: undefined, trashedByName: undefined, purgeOn: undefined }, "Restaurou da lixeira");
  }
  if (file.status !== "ativo") return { error: file.status === "lixeira" ? "O arquivo está na lixeira. Restaure antes de mudar." : "O envio deste arquivo ainda não terminou." };
  if (change.kind === "excluir") return next({ status: "lixeira", trashedAt: ctx.at, trashedByName: ctx.byName, purgeOn: addDays(ctx.today, DRIVE_TRASH_DAYS) }, "Mandou para a lixeira");
  if (change.kind === "renomear") {
    const name = change.name;
    return name === file.name ? { error: "O nome é o mesmo." } : next({ name }, `Mudou o nome de "${file.name}" para "${name}"`);
  }
  if (change.kind === "publicar") {
    const published = publish(file, change, ctx);
    if (!published) return { file };
    return "error" in published ? published : next(published.patch, published.text);
  }
  if (change.kind === "despublicar") return file.inApp ? next(OUT_OF_APP, "Tirou do app do cliente") : { file };
  const place: DrivePlace = {
    clientId: change.clientId === undefined ? file.clientId : change.clientId,
    folder: change.folder ?? file.folder,
    competence: change.competence === undefined ? file.competence : change.competence,
  };
  if (samePlace(place, file)) return { file };
  // Nada do que era de um cliente chega ao outro: nem o lugar no app, nem o pedido ou a conversa em que o arquivo veio, nem
  // a marca de que já foi pelo WhatsApp. O que o cliente mandou passa a ser um arquivo do escritório: o novo não o enviou.
  const leaves = place.clientId !== file.clientId ? { ...OUT_OF_APP, fromClient: undefined, askId: undefined, ticketIds: undefined, wa: undefined } : {};
  return next({ ...place, ...leaves }, `Moveu para ${placeLabel(place, ctx.folders, ctx.clientName)}${file.inApp && "inApp" in leaves ? " e tirou do app do cliente" : ""}`);
}

const OUT_OF_APP = { inApp: undefined, app: undefined } as const;

function publish(file: DriveFile, info: PaymentInfo, ctx: Pick<FileChangeContext, "at" | "byName">): { patch: Partial<DriveFile>; text: string } | { error: string } | null {
  if (!file.clientId) return { error: "Este arquivo é do escritório. Escolha o cliente antes de pôr no app." };
  const problem = paymentProblem(info);
  if (problem) return { error: problem };
  const { dueDate, amount } = info;
  // Sem os espaços e pontos com que foi colado: é como o aplicativo do banco aceita.
  const payCode = info.payCode ? parsePayCode(info.payCode)?.code : undefined;
  if (!file.inApp || !file.app) return { patch: { inApp: true, app: { at: ctx.at, byName: ctx.byName, dueDate, amount, payCode } }, text: "Pôs no app do cliente" };
  const { dueDate: d, amount: a, payCode: c } = file.app;
  if (d === dueDate && a === amount && c === payCode) return null;
  return { patch: { app: { ...file.app, dueDate, amount, payCode } }, text: "Corrigiu a guia no app do cliente" };
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export const SHARE_DAYS = [7, 30, 90] as const;
export const SHARE_DEFAULT_DAYS = 30;
/** Aberturas por link: acima disto é abuso (o endereço vazou), e não um cliente baixando a guia. */
export const SHARE_MAX_OPENS = 500;
/** Uma resposta só para inexistente, vencido e cancelado: não revela que o link existiu. */
export const SHARE_INVALID_MESSAGE = "Link inválido ou expirado";
export const sharePath = (token: string): string => `/compartilhado/${token}`;
/** No lugar do arquivo, no endereço: todos num .zip. */
export const SHARE_ALL_FILES = "todos";

export type ShareState = "ativo" | "expirado" | "cancelado";
export const SHARE_STATE_LABELS: Record<ShareState, string> = { ativo: "Ativo", expirado: "Expirado", cancelado: "Cancelado" };
export function shareState(share: Pick<DriveShare, "expiresOn" | "revokedAt" | "opens">, today: string): ShareState {
  if (share.revokedAt) return "cancelado";
  return share.expiresOn < today || share.opens >= SHARE_MAX_OPENS ? "expirado" : "ativo";
}

/** Mensagem pronta para o WhatsApp ou o e-mail. */
export function shareMessage({ officeName, names, url, expiresOn }: { officeName: string; names: readonly string[]; url: string; expiresOn: string }): string {
  const shown = names.slice(0, 10).map((n) => `• ${n}`);
  if (names.length > shown.length) shown.push(`• e mais ${names.length - shown.length}`);
  return [names.length === 1 ? "Olá! Segue o documento:" : "Olá! Seguem os documentos:", ...shown, "", `Abra aqui (até ${brDate(expiresOn)}):`, url, "", officeName].join("\n");
}

/** Número que o WhatsApp reconhece: com DDD ou, escrito com "+", com o código do país. "" = não dá para ir direto à conversa. */
function whatsappNumber(phone: string | undefined): string {
  const digits = toInternationalDigits(phone);
  return digits.length >= 12 || phone?.trim().startsWith("+") ? digits : "";
}

/** Conversa do WhatsApp com a mensagem escrita. Sem um número válido, ele pergunta para quem mandar. */
export const whatsappMessageHref = (phone: string | undefined, text: string): string => `https://wa.me/${whatsappNumber(phone)}?text=${encodeURIComponent(text)}`;

/** Conversa pedindo os documentos do mês ao cliente. */
export const askDocumentsHref = (phone: string | undefined, officeName: string, month: string): string =>
  whatsappMessageHref(phone, `Olá! Aqui é do escritório ${officeName}. Ainda não recebemos os documentos de ${monthLabel(month)}. Pode mandar por aqui?`);

// ---------------------------------------------------------------------------
// Por cliente no mês
// ---------------------------------------------------------------------------

export interface ClientMonthRow {
  id: string;
  name: string;
  /** Arquivos do mês em cada pasta. */
  counts: Record<string, number>;
  total: number;
}

/** Arquivos do mês por cliente e pasta. Quem não tem nada (na pasta escolhida, se houver) vem primeiro. */
export function clientMonth(files: readonly Pick<DriveFile, "clientId" | "folder">[], clients: readonly { id: string; name: string }[], folder?: string): ClientMonthRow[] {
  const rows = new Map(clients.map((c) => [c.id, { id: c.id, name: c.name, counts: {} as Record<string, number>, total: 0 }]));
  for (const f of files) {
    const row = f.clientId ? rows.get(f.clientId) : undefined;
    if (!row) continue;
    row.counts[f.folder] = (row.counts[f.folder] ?? 0) + 1;
    row.total++;
  }
  const missing = (r: ClientMonthRow) => (folder ? !r.counts[folder] : r.total === 0);
  return [...rows.values()].sort((a, b) => Number(missing(b)) - Number(missing(a)) || a.name.localeCompare(b.name, "pt-BR"));
}

/** Períodos oferecidos nos seletores: do mês que vem a três anos atrás e, depois, os anos inteiros. */
export function competenceOptions(today: string, current?: string): { value: string; label: string }[] {
  const month = monthOf(today);
  const year = Number(today.slice(0, 4));
  const values = [...Array.from({ length: 37 }, (_, i) => addMonths(month, 1 - i)), ...Array.from({ length: 7 }, (_, i) => String(year + 1 - i))];
  if (current && !values.includes(current)) values.unshift(current);
  return values.map((value) => ({ value, label: value.length === 4 ? `Ano ${value}` : competenceLabel(value) }));
}
