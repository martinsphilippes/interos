/**
 * Portal do Contador — Assistente de IA (seção 8.7): dúvidas fiscais, contábeis e de departamento pessoal, com a fonte
 * oficial ao lado. Aqui fica o que não depende da IA: quanto cada pergunta conta no mês, o que sai daqui para ela (sem
 * dado pessoal) e como a resposta vira texto com as fontes numeradas. Puro.
 */
import { isValidCpf } from "../documents";
import { fileExtension, formatBytes } from "../stored-files";
import type { BaseEntity } from "../types";
import { SUGGESTED_TAGS, TAX_REGIME_LABELS, type OfficeClient } from "./office-clients";
import { MONTH_NAMES } from "./office-tasks";

// ---------------------------------------------------------------------------
// O que fica gravado
// ---------------------------------------------------------------------------

/** Conversa com o assistente. É de quem perguntou, até a pessoa compartilhar com o escritório. */
export interface AssistantChat extends BaseEntity {
  officeId: string;
  ownerId: string;
  ownerName: string;
  title: string;
  shared: boolean;
  /** Cliente de quem se fala (`OfficeClient.id`), escolhido na primeira pergunta: dá o contexto, sem dizer quem é. */
  clientId?: string;
  /** Última pergunta. */
  lastAt: string;
}

/** O arquivo da pergunta não é guardado: só o nome e a impressão digital, para não contar duas vezes na mesma conversa. */
export interface AssistantFile {
  name: string;
  size: number;
  sha256: string;
}

export interface AssistantSource {
  url: string;
  title: string;
}

export type AssistantTurnStatus = "respondendo" | "pronta" | "falhou";

/** Uma pergunta e a resposta dela. Id `<escritório>__<código do navegador>`: repetir o envio não pergunta de novo. */
export interface AssistantTurn extends BaseEntity {
  officeId: string;
  chatId: string;
  /** Quem perguntou. */
  ownerId: string;
  /** Já sem dado pessoal (`hidePersonalData`). */
  question: string;
  file?: AssistantFile;
  status: AssistantTurnStatus;
  /** Quanto contou no mês, e em qual (AAAA-MM): na falha, volta para o mesmo mês. */
  weight: number;
  month: string;
  /** Texto com "[^1]" onde cada fonte foi usada. */
  answer?: string;
  sources?: AssistantSource[];
  /** A resposta parou no limite de tamanho. */
  cut?: boolean;
  failure?: AssistantFailure;
  helpful?: boolean;
  /** O que faltou, nas palavras de quem perguntou. Quem escreve manda a pergunta e a resposta à Intercert. */
  feedback?: string;
}

export const assistantTurnId = (officeId: string, code: string) => `${officeId}__${code}`;

/** Uso do escritório no mês. Id `<escritório>__<AAAA-MM>`. Sem pergunta nem resposta: é o que a Intercert vê. */
export interface AssistantUsage extends BaseEntity {
  officeId: string;
  month: string;
  /** Perguntas que contaram; a que falha volta. */
  used: number;
  /** Tentativas, com as que falharam: a falha não conta, mas pode custar. */
  tries: number;
  /** Quanto cada pessoa usou (id da pessoa). */
  byPerson: Record<string, number>;
  answers: number;
  searches: number;
  /** Custo estimado em milionésimos de dólar. */
  costMicros: number;
  helpful: number;
  unhelpful: number;
}

export const assistantUsageId = (officeId: string, month: string) => `${officeId}__${month}`;

// ---------------------------------------------------------------------------
// Quanto cabe no mês
// ---------------------------------------------------------------------------

/** Perguntas por mês de cada escritório, quando a ficha dele não diz outro número. */
export const ASSISTANT_MONTHLY_QUESTIONS = 100;
export const ASSISTANT_MAX_MONTHLY_QUESTIONS = 5000;
/** Tentativas no mês, para cada pergunta do limite: fecha a conta de quem só provoca falha. */
export const ASSISTANT_TRIES_PER_QUESTION = 3;
/** Pergunta com arquivo lê dezenas de páginas. */
export const ASSISTANT_FILE_WEIGHT = 3;
/** Conversa longa custa mais a cada pergunta e responde pior. */
export const ASSISTANT_MAX_CHAT_QUESTIONS = 20;
export const ASSISTANT_MAX_QUESTION = 4000;
export const ASSISTANT_MAX_FEEDBACK = 500;
export const ASSISTANT_MAX_TITLE = 80;
/** Resposta que não chegou nisto não chega mais: o servidor parou no meio. */
export const ASSISTANT_STUCK_MS = 5 * 60 * 1000;
/** Conversa particular de quem saiu do escritório: apagada depois destes dias. A compartilhada fica. */
export const ASSISTANT_KEEP_DAYS_AFTER_LEAVING = 30;

export const assistantLimit = (questions: number | undefined): number => questions ?? ASSISTANT_MONTHLY_QUESTIONS;

export interface AssistantQuota {
  used: number;
  limit: number;
  left: number;
  /** "perto": já passou de 80%. */
  state: "ok" | "perto" | "esgotado";
  /** Dia em que volta a zero (AAAA-MM-DD). */
  renewsOn: string;
}

/** "01/01". */
const dayMonth = (day: string) => day.split("-").reverse().slice(0, 2).join("/");

export function assistantQuota(used: number, limit: number, month: string): AssistantQuota {
  const [year, m] = month.split("-").map(Number);
  const renewsOn = m === 12 ? `${year + 1}-01-01` : `${year}-${String(m + 1).padStart(2, "0")}-01`;
  const left = Math.max(0, limit - used);
  return { used, limit, left, state: left === 0 ? "esgotado" : used >= limit * 0.8 ? "perto" : "ok", renewsOn };
}

/** Quanto a pergunta conta. O mesmo arquivo, de novo na mesma conversa, já foi contado. */
export const questionWeight = (file: Pick<AssistantFile, "sha256"> | undefined, turns: readonly Pick<AssistantTurn, "file" | "status">[]): number =>
  file && !turns.some((t) => t.status === "pronta" && t.file?.sha256 === file.sha256) ? ASSISTANT_FILE_WEIGHT : 1;

/** Por que a pergunta não cabe no mês; null = cabe. */
export function quotaProblem(quota: AssistantQuota, weight: number): string | null {
  if (quota.left >= weight) return null;
  if (!quota.left) return `As ${quota.limit} perguntas deste mês acabaram. Elas voltam em ${dayMonth(quota.renewsOn)}. Se o escritório precisa de mais, fale com a Intercert.`;
  return `Pergunta com arquivo conta por ${weight}, e ${quota.left === 1 ? "resta 1" : `restam ${quota.left}`} neste mês. Pergunte sem o arquivo ou espere até ${dayMonth(quota.renewsOn)}.`;
}

/** O aviso ao responsável quando passa de 80% ou acaba; null = ainda não é hora. */
export function quotaNotice(quota: AssistantQuota, month: string): { title: string; body: string } | null {
  if (quota.state === "ok") return null;
  const name = MONTH_NAMES[Number(month.slice(5)) - 1];
  return {
    title: quota.state === "esgotado" ? `Assistente de IA: as ${quota.limit} perguntas de ${name} acabaram` : `Assistente de IA: ${quota.used} das ${quota.limit} perguntas de ${name} já foram`,
    body: `Elas voltam em ${dayMonth(quota.renewsOn)}. Se o escritório precisa de mais, fale com a Intercert.`,
  };
}

/** A conversa chegou ao limite: a próxima pergunta é em outra. */
export const isChatFull = (turns: readonly Pick<AssistantTurn, "status">[]): boolean => turns.filter((t) => t.status === "pronta").length >= ASSISTANT_MAX_CHAT_QUESTIONS;

export const isStuck = (turn: Pick<AssistantTurn, "status" | "createdAt">, now: Date): boolean => turn.status === "respondendo" && now.getTime() - Date.parse(turn.createdAt) > ASSISTANT_STUCK_MS;

// ---------------------------------------------------------------------------
// O que sai daqui para a IA
// ---------------------------------------------------------------------------

const PERSONAL: readonly { label: string; pattern: RegExp; accept?: (match: string) => boolean }[] = [
  // Só começa no início da palavra: sem isso, um arquivo com um texto enorme sem espaço prenderia o servidor por minutos.
  { label: "e-mail", pattern: /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { label: "CPF", pattern: /(?<![\d.])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, accept: isValidCpf },
  { label: "PIS", pattern: /(?<![\d.])\d{3}\.\d{5}\.\d{2}-\d(?!\d)/g },
  // Com DDD: "(81) 3333-4444", "81 99999-8888", "+55 81 99999-8888", ou o celular só com os números.
  { label: "telefone", pattern: /(?<![\d./-])(?:\+?55[ .-]?)?(?:\(\d{2}\) ?\d{4,5}[- ]?\d{4}|[1-9]\d[ -]\d{4,5}-\d{4}|[1-9][1-9]9\d{8})(?![\d./-])/g },
];

/** Troca CPF, PIS, e-mail e telefone por "[CPF omitido]": a IA não precisa deles para responder. */
export function hidePersonalData(text: string): { text: string; hidden: string[] } {
  const hidden = new Set<string>();
  let out = text;
  for (const { label, pattern, accept } of PERSONAL)
    out = out.replace(pattern, (match) => {
      if (accept && !accept(match)) return match;
      hidden.add(label);
      return `[${label} omitido]`;
    });
  return { text: out, hidden: [...hidden] };
}

/** O que a IA fica sabendo do cliente: o bastante para acertar a regra, nada que diga quem é. */
export function clientFacts(client: Pick<OfficeClient, "document" | "taxRegime" | "city" | "state" | "tags">): string {
  const kind = client.taxRegime ? TAX_REGIME_LABELS[client.taxRegime] : client.document.length === 11 ? TAX_REGIME_LABELS.pessoa_fisica : "Empresa, regime tributário não informado";
  const place = [client.city, client.state].filter(Boolean).join("/");
  // Etiqueta livre pode ter nome de gente: só vão as sugeridas pelo sistema.
  const tags = (client.tags ?? []).filter((t) => (SUGGESTED_TAGS as readonly string[]).includes(t));
  return `${[kind, place && `em ${place}`].filter(Boolean).join(", ")}.${tags.map((t) => ` ${t}.`).join("")}`;
}

export interface HistoryMessage {
  role: "user" | "assistant";
  text: string;
}

/** Conversa anterior que acompanha cada pergunta (perto de 15 mil "tokens"); a mais antiga fica de fora. */
export const ASSISTANT_HISTORY_MAX_TEXT = 50_000;

/**
 * As perguntas e respostas anteriores, só o texto: os trechos da busca custariam de novo a cada pergunta. O nome do
 * arquivo fica de fora: costuma ter nome de gente ("Holerite Joana.pdf").
 */
export function chatHistory(turns: readonly Pick<AssistantTurn, "status" | "question" | "answer" | "sources" | "file">[]): HistoryMessage[] {
  const out: HistoryMessage[] = [];
  let room = ASSISTANT_HISTORY_MAX_TEXT;
  for (const t of [...turns].reverse()) {
    if (t.status !== "pronta" || !t.answer) continue;
    const question = t.file ? `[Pergunta feita com um arquivo]\n${t.question}` : t.question;
    const answer = `${t.answer.replace(/\[\^\d+\]/g, "")}${t.sources?.length ? `\n\nFontes: ${t.sources.map((s) => s.url).join(" ")}` : ""}`;
    room -= question.length + answer.length;
    if (room < 0) break;
    out.unshift({ role: "user", text: question }, { role: "assistant", text: answer });
  }
  return out;
}

/** Título da conversa: o começo da primeira pergunta, sem cortar palavra. */
export function chatTitle(question: string): string {
  const line = question.trim().split("\n", 1)[0].replace(/\s+/g, " ").trim();
  if (line.length <= ASSISTANT_MAX_TITLE) return line || "Conversa";
  const cut = line.slice(0, ASSISTANT_MAX_TITLE - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

// ---------------------------------------------------------------------------
// Arquivo da pergunta
// ---------------------------------------------------------------------------

/** Um pedido só: a hospedagem aceita até ~4,5 MB. */
export const ASSISTANT_FILE_MAX_BYTES = 4 * 1024 * 1024;
/** A planilha é compactada: aberta, fica muitas vezes maior. O mesmo limite da importação de clientes. */
export const ASSISTANT_SHEET_MAX_BYTES = 1_500_000;
/** Texto de planilha, XML e TXT que cabe numa pergunta (perto de 40 mil "tokens"). */
export const ASSISTANT_FILE_MAX_TEXT = 120_000;

export type AssistantFileKind = "pdf" | "imagem" | "planilha" | "texto";

const FILE_KINDS: Record<string, AssistantFileKind> = { pdf: "pdf", png: "imagem", jpg: "imagem", jpeg: "imagem", webp: "imagem", xlsx: "planilha", csv: "texto", txt: "texto", xml: "texto" };
export const ASSISTANT_FILE_ACCEPT = Object.keys(FILE_KINDS).map((e) => `.${e}`).join(",");

export const assistantFileKind = (name: string): AssistantFileKind | null => FILE_KINDS[fileExtension(name)] ?? null;

/** Por que o arquivo não serve; null = serve. */
export function assistantFileProblem(file: { name: string; size: number }): string | null {
  const kind = assistantFileKind(file.name);
  if (!kind) return "Este tipo de arquivo não serve. Envie PDF, imagem, XML, planilha (.xlsx ou .csv) ou texto.";
  if (!file.size) return "O arquivo está vazio.";
  if (kind === "planilha" && file.size > ASSISTANT_SHEET_MAX_BYTES) return `A planilha passa de ${formatBytes(ASSISTANT_SHEET_MAX_BYTES)}, o limite por pergunta. Envie só a aba da dúvida.`;
  if (file.size > ASSISTANT_FILE_MAX_BYTES) return `O arquivo passa de ${formatBytes(ASSISTANT_FILE_MAX_BYTES)}, o limite por pergunta. Envie só as páginas da dúvida.`;
  return null;
}

// ---------------------------------------------------------------------------
// A resposta
// ---------------------------------------------------------------------------

/** Onde a busca procura: governo, Justiça, Legislativo e conselhos. Subdomínio entra junto. */
export const OFFICIAL_DOMAINS = ["gov.br", "jus.br", "leg.br", "mp.br", "cfc.org.br", "cpc.org.br"] as const;

/** Endereço que pode virar link na tela; null = não é de internet. */
export function safeUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Só endereço de site oficial vira link no texto da resposta: o resto a IA pode ter lembrado errado. null = fica o texto. */
export function officialUrl(raw: string): string | null {
  const url = safeUrl(raw);
  const host = url && new URL(url).hostname;
  return host && OFFICIAL_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`)) ? url : null;
}

/** "planalto.gov.br": o que a pessoa reconhece antes de abrir. */
export function sourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\d*\./, "");
  } catch {
    return url;
  }
}

/**
 * Monta a resposta conforme ela chega. Cada trecho apoiado numa fonte ganha o número dela no fim ("[^1]"), antes do
 * espaço ou da quebra de linha: por isso o branco do fim de cada pedaço espera o próximo.
 */
export class AnswerBuilder {
  private text = "";
  private blank = "";
  private cited = new Set<number>();
  readonly sources: AssistantSource[] = [];

  private emit(piece: string): string {
    this.text += piece;
    return piece;
  }

  add(delta: string): string {
    const all = this.blank + delta;
    const body = all.trimEnd();
    this.blank = all.slice(body.length);
    return this.emit(body);
  }

  cite(raw: { url: string; title?: string | null }): void {
    const url = safeUrl(raw.url);
    if (!url) return;
    let at = this.sources.findIndex((s) => s.url === url);
    if (at < 0) at = this.sources.push({ url, title: raw.title?.trim() || sourceHost(url) }) - 1;
    this.cited.add(at + 1);
  }

  /** Fim de um trecho: os números das fontes dele. */
  endBlock(): string {
    const marks = [...this.cited].sort((a, b) => a - b).map((n) => `[^${n}]`);
    this.cited.clear();
    return this.emit(marks.join(""));
  }

  get answer(): string {
    return this.text.trim();
  }
}

// ---------------------------------------------------------------------------
// Falhas e custo
// ---------------------------------------------------------------------------

export const ASSISTANT_FAILURES = {
  fora_do_ar: "O assistente está fora do ar. A pergunta não contou: tente de novo em alguns minutos.",
  ocupado: "O assistente está com muitas perguntas ao mesmo tempo. Esta não contou: tente de novo em um minuto.",
  recusada: "O assistente não responde a esse tipo de pergunta. Ela não contou.",
  arquivo: "O assistente não conseguiu ler o arquivo: veja se ele abre normalmente e se não tem senha. A pergunta não contou.",
  arquivo_grande: "O arquivo tem conteúdo demais para uma pergunta. Envie só as páginas ou as linhas da dúvida. A pergunta não contou.",
  interrompida: "A resposta parou no meio. A pergunta não contou: faça de novo.",
} as const;
export type AssistantFailure = keyof typeof ASSISTANT_FAILURES;

export interface AnswerUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  searches: number;
}

/** Dólares por milhão de "tokens" (= milionésimos de dólar por token) e por mil buscas. Fonte: página de preços da Anthropic, 28/12/2026. */
const PRICES = {
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
} as const;
const MICROS_PER_SEARCH = 10_000;

export type AssistantModel = keyof typeof PRICES;
export const ASSISTANT_MODELS = Object.keys(PRICES) as AssistantModel[];

export function answerCostMicros(model: AssistantModel, u: AnswerUsage): number {
  const p = PRICES[model];
  return Math.round(u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite + u.searches * MICROS_PER_SEARCH);
}

const dollars = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" });
/** "US$ 0,17". */
export const costLabel = (micros: number): string => dollars.format(micros / 1_000_000);

// ---------------------------------------------------------------------------
// O que a tela recebe
// ---------------------------------------------------------------------------

export interface TurnView {
  id: string;
  question: string;
  fileName?: string;
  status: AssistantTurnStatus;
  answer?: string;
  sources: AssistantSource[];
  cut?: boolean;
  /** Por que não houve resposta, na frase que a pessoa lê. */
  failure?: string;
  helpful?: boolean;
  /** Já contou à Intercert o que faltou. */
  told?: boolean;
  at: string;
  /** Resposta de tempos atrás: regra e prazo podem ter mudado. */
  old?: boolean;
}

const OLD_ANSWER_DAYS = 60;

export function turnView(turn: AssistantTurn, now: Date): TurnView {
  const stuck = isStuck(turn, now);
  return {
    id: turn.id,
    question: turn.question,
    fileName: turn.file?.name,
    status: stuck ? "falhou" : turn.status,
    answer: turn.answer,
    sources: turn.sources ?? [],
    cut: turn.cut,
    failure: stuck || turn.status === "falhou" ? ASSISTANT_FAILURES[turn.failure ?? "interrompida"] : undefined,
    helpful: turn.helpful,
    told: turn.feedback ? true : undefined,
    at: turn.createdAt,
    old: now.getTime() - Date.parse(turn.createdAt) > OLD_ANSWER_DAYS * 86_400_000 || undefined,
  };
}

/** Um pedaço da resposta, ou o que está sendo pesquisado. */
export type AnswerPiece = { kind: "texto"; text: string } | { kind: "busca"; query: string };

/** Uma linha da resposta em fluxo (NDJSON). */
export type AssistantLine =
  | { kind: "inicio"; chatId: string; question: string }
  | AnswerPiece
  /** Nada de novo: só segura a conexão enquanto a IA pensa. */
  | { kind: "espera" }
  | { kind: "fim"; turn: TurnView };

// ---------------------------------------------------------------------------
// Para começar
// ---------------------------------------------------------------------------

/** Perguntas de exemplo: mostram o tipo de dúvida que ele resolve. O clique só preenche o campo. */
export const ASSISTANT_EXAMPLES = [
  { subject: "Simples Nacional", question: "Como calcular o Fator R e em que situação a empresa de serviços passa do Anexo V para o Anexo III?" },
  { subject: "Fiscal", question: "Como calcular o DIFAL na venda interestadual para consumidor final que não contribui com o ICMS?" },
  { subject: "Reforma Tributária", question: "O que muda na emissão da nota fiscal por causa do IBS e da CBS, e a partir de quando?" },
  { subject: "Departamento pessoal", question: "Quais são os prazos para pagar as férias e a rescisão, e qual é a multa por atraso?" },
] as const;
