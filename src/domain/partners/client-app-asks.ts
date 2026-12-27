/**
 * AppInter (seção 8.5): pedidos de documento ao cliente e as regras que os criam todo mês. Puro.
 *
 * O pedido tem lugar certo no DriveInter (cliente, pasta e mês): o arquivo que o cliente manda já cai arquivado. Ele fica
 * "recebido" assim que o primeiro arquivo chega, sem alguém ter de conferir um a um; se veio errado, o escritório devolve
 * dizendo o que faltou.
 */
import type { BaseEntity } from "../types";
import { addBusinessDays, addDays, addMonths, dayKeyOf, daysBetween, daysInMonth, isDayKey, isMonthKey, monthOf } from "./bank-calendar";
import { seesFolder, shortDay, type AppPerson } from "./client-app";
import type { OfficeClient, TaxRegime } from "./office-clients";
import { GENERAL_FOLDER, withLog, type DriveLogEntry, type DrivePlace } from "./office-drive";
import { audienceOf, competenceEnd, competenceLabel, occurrenceIn, type RoutineAudience, type RoutineDue, type RoutineRecurrence } from "./office-tasks";

// ---------------------------------------------------------------------------
// Pedido
// ---------------------------------------------------------------------------

export type AskStatus = "aberto" | "recebido" | "dispensado";

export interface AppAsk extends BaseEntity, DrivePlace {
  officeId: string;
  clientId: string;
  title: string;
  /** O que mandar, com as palavras do escritório. */
  note?: string;
  dueDate: string;
  /** Mês do prazo (aaaa-mm): consulta por igualdade. */
  month: string;
  status: AskStatus;
  fileIds: string[];
  /** O que o cliente escreveu, em vez do arquivo ou junto com ele ("Vendi R$ 5.000", "Ninguém faltou"). */
  answer?: string;
  /** Veio de um pedido mensal. */
  ruleId?: string;
  /** Alguém mudou este pedido à mão: a regra não mexe mais nele. */
  edited?: boolean;
  /** Devolvido pelo escritório: o que faltou ou veio errado. Sai quando chega arquivo novo. */
  returned?: { at: string; byName: string; reason: string };
  /** Como fechou, quando não foi por arquivo: o cliente disse que não tem, ou o escritório dispensou. */
  reason?: string;
  closedByClient?: boolean;
  closedAt?: string;
  /** Dia do fechamento no fuso da operação, para saber se foi no prazo. */
  closedOn?: string;
  closedByName?: string;
  log: DriveLogEntry[];
}

export const MAX_ASK_TITLE = 80;
export const MAX_ASK_NOTE = 500;
export const MAX_ASK_FILES = 50;
export const MAX_ASK_ANSWER = 1000;
/** Pedidos avulsos criados de uma vez (um por cliente). */
export const MAX_NEW_ASKS = 500;

export interface AskInput {
  title: string;
  note?: string;
  folder: string;
  competence: string | null;
  dueDate: string;
}

export function askProblem(a: Pick<AskInput, "title" | "note" | "dueDate">, today: string): string | null {
  if (a.title.trim().length < 3) return "Diga o que o cliente precisa mandar.";
  if (a.title.trim().length > MAX_ASK_TITLE) return `O pedido tem mais de ${MAX_ASK_TITLE} letras. Use o detalhe para explicar.`;
  if ((a.note ?? "").length > MAX_ASK_NOTE) return `O detalhe tem mais de ${MAX_ASK_NOTE} letras.`;
  if (!isDayKey(a.dueDate)) return "Informe até quando o cliente precisa mandar.";
  if (a.dueDate < today) return "O prazo não pode ser no passado.";
  return a.dueDate > addDays(today, 400) ? "O prazo está longe demais. Confira o ano." : null;
}

export type AskState = "devolvido" | "atrasado" | "hoje" | "aberto" | "recebido" | "dispensado";
export const ASK_STATE_LABELS: Record<AskState, string> = { devolvido: "Devolvido", atrasado: "Atrasado", hoje: "É hoje", aberto: "No prazo", recebido: "Recebido", dispensado: "Dispensado" };
export function askState(a: Pick<AppAsk, "status" | "dueDate" | "returned">, today: string): AskState {
  if (a.status !== "aberto") return a.status;
  if (a.returned) return "devolvido";
  return a.dueDate < today ? "atrasado" : a.dueDate === today ? "hoje" : "aberto";
}

/** Prazo do pedido, como se fala. */
export function askDueText(due: string, today: string): string {
  const days = daysBetween(today, due);
  if (days === 0) return "Para hoje";
  if (days === 1) return "Para amanhã";
  return days < 0 ? `Atrasado desde ${shortDay(due, today)}` : `Até ${shortDay(due, today)}`;
}

/** "Extrato bancário de 11/2026". */
export const askName = (a: Pick<AppAsk, "title" | "competence">): string => (a.competence ? `${a.title} de ${competenceLabel(a.competence)}` : a.title);

/** Nome das fotos mandadas em resposta: "IMG_2041" não diz nada a quem vai arquivar. */
export const askFileName = (a: Pick<AppAsk, "title" | "competence">): string => `${a.title}${a.competence ? ` ${a.competence.slice(5)}-${a.competence.slice(0, 4)}` : ""}`.replace(/[\\/:*?"<>|]+/g, "-");

export type AskChange =
  /** Chegou arquivo (do cliente pelo app, ou posto pelo escritório). */
  | { kind: "receber"; fileIds: readonly string[] }
  /** O cliente respondeu por escrito: serve para o que não tem papel, como o faturamento do MEI e as faltas do mês. */
  | { kind: "escrever"; text: string }
  /** O cliente mandou por outro caminho (WhatsApp, e-mail, papel). */
  | { kind: "receber_fora" }
  /** O cliente diz que não tem ("sem movimento no mês"). */
  | { kind: "nao_tenho"; reason?: string }
  | { kind: "dispensar"; reason?: string }
  | { kind: "devolver"; reason: string }
  /** Desfaz "não tenho", "dispensar" e "recebido por fora". */
  | { kind: "reabrir" }
  | ({ kind: "alterar" } & Pick<AskInput, "title" | "note" | "dueDate">);

export interface AskChangeContext {
  at: string;
  today: string;
  byName: string;
}

/** O pedido depois da mudança, com o histórico. */
export function changeAsk(ask: AppAsk, change: AskChange, ctx: AskChangeContext): { ask: AppAsk } | { error: string } {
  const next = (patch: Partial<AppAsk>, text: string) => ({ ask: { ...ask, ...patch, log: withLog(ask.log, { at: ctx.at, byName: ctx.byName, text }) } });
  const closed = { closedAt: ctx.at, closedOn: ctx.today, closedByName: ctx.byName };
  const open = { status: "aberto", closedAt: undefined, closedOn: undefined, closedByName: undefined, closedByClient: undefined, reason: undefined } as const;
  switch (change.kind) {
    case "receber": {
      const added = change.fileIds.filter((id) => !ask.fileIds.includes(id));
      if (!added.length) return { ask };
      if (ask.fileIds.length + added.length > MAX_ASK_FILES) return { error: `Este pedido já tem ${ask.fileIds.length} arquivos. O limite é ${MAX_ASK_FILES}.` };
      const received: Partial<AppAsk> = { status: "recebido", fileIds: [...ask.fileIds, ...added], returned: undefined, reason: undefined, closedByClient: undefined };
      // Cada arquivo chega sozinho: só o primeiro entra no histórico (os outros aparecem na lista do pedido).
      return ask.status === "recebido" ? { ask: { ...ask, ...received } } : next({ ...received, ...closed }, "Mandou o que foi pedido");
    }
    case "escrever": {
      const text = change.text.trim();
      if (!text) return { error: "Escreva a resposta." };
      const answer = [ask.answer, text].filter(Boolean).join("\n\n");
      if (answer.length > MAX_ASK_ANSWER) return { error: `A resposta passou de ${MAX_ASK_ANSWER} letras. Mande um arquivo.` };
      const received: Partial<AppAsk> = { status: "recebido", answer, returned: undefined, reason: undefined, closedByClient: undefined };
      return ask.status === "recebido" ? { ask: { ...ask, ...received } } : next({ ...received, ...closed }, "Respondeu por escrito");
    }
    case "receber_fora":
      if (ask.status !== "aberto") return { error: "Este pedido já foi respondido." };
      return next({ status: "recebido", returned: undefined, reason: "Recebido por fora do app", ...closed }, "Marcou como recebido por fora do app");
    case "nao_tenho":
      if (ask.status !== "aberto") return { error: "Este pedido já foi respondido." };
      return next({ status: "dispensado", reason: change.reason?.trim() || undefined, returned: undefined, closedByClient: true, ...closed }, `Respondeu que não tem${change.reason?.trim() ? `: ${change.reason.trim()}` : ""}`);
    case "dispensar":
      if (ask.status !== "aberto") return { error: "Só um pedido em aberto pode ser dispensado." };
      return next({ status: "dispensado", reason: change.reason?.trim() || undefined, returned: undefined, closedByClient: undefined, ...closed }, `Dispensou${change.reason?.trim() ? `: ${change.reason.trim()}` : ""}`);
    case "devolver": {
      const reason = change.reason.trim();
      if (ask.status === "aberto") return { error: "O cliente ainda não respondeu este pedido." };
      if (reason.length < 3) return { error: "Diga ao cliente o que faltou ou o que veio errado." };
      return next({ ...open, returned: { at: ctx.at, byName: ctx.byName, reason } }, `Devolveu: ${reason}`);
    }
    case "reabrir":
      if (ask.status === "aberto" || ask.fileIds.length || ask.answer) return { error: "Este pedido não pode ser reaberto. Se a resposta veio errada, devolva dizendo o que faltou." };
      return next(open, "Reabriu o pedido");
    case "alterar": {
      if (ask.status !== "aberto") return { error: "Só um pedido em aberto pode mudar." };
      const problem = askProblem(change, ctx.today);
      if (problem) return { error: problem };
      const [title, note] = [change.title.trim(), change.note?.trim() || undefined];
      if (title === ask.title && note === ask.note && change.dueDate === ask.dueDate) return { ask };
      return next({ title, note, dueDate: change.dueDate, month: monthOf(change.dueDate), edited: true }, change.dueDate !== ask.dueDate ? `Mudou o prazo para ${shortDay(change.dueDate, ctx.today)}` : "Alterou o pedido");
    }
  }
}

// ---------------------------------------------------------------------------
// Pedidos que se repetem
// ---------------------------------------------------------------------------

export const ASK_RECURRENCES = ["mensal", "trimestral", "anual"] as const satisfies readonly RoutineRecurrence[];
export type AskRecurrence = (typeof ASK_RECURRENCES)[number];

export interface AskRule extends BaseEntity {
  officeId: string;
  title: string;
  note?: string;
  folder: string;
  recurrence: AskRecurrence;
  due: RoutineDue;
  /** Clientes ativos por regime e etiqueta, ou escolhidos (nunca "o próprio escritório"). */
  audience: RoutineAudience;
  active: boolean;
  /** Veio das sugestões prontas (não é sugerida de novo). */
  starterKey?: string;
  updatedBy?: string;
}
export type AskRuleInput = Pick<AskRule, "title" | "note" | "folder" | "recurrence" | "due" | "audience">;

export const MAX_ASK_RULES = 50;

export function askRuleProblem(r: AskRuleInput): string | null {
  if (r.title.trim().length < 3) return "Diga o que o cliente precisa mandar.";
  if (r.title.trim().length > MAX_ASK_TITLE) return `O pedido tem mais de ${MAX_ASK_TITLE} letras. Use o detalhe para explicar.`;
  if ((r.note ?? "").length > MAX_ASK_NOTE) return `O detalhe tem mais de ${MAX_ASK_NOTE} letras.`;
  const between = (v: number | undefined, min: number, max: number) => v !== undefined && Number.isInteger(v) && v >= min && v <= max;
  if (r.due.kind === "dia" && !between(r.due.day, 1, 31)) return "Informe o dia do prazo (1 a 31).";
  if (r.due.kind === "dia_util" && !between(r.due.day, 1, 22)) return "Informe qual dia útil (1 a 22).";
  if (r.recurrence === "anual" ? !between(r.due.month, 1, 12) || !between(r.due.yearsAfter ?? 0, 0, 1) : !between(r.due.monthsAfter ?? 0, 0, 3)) return "Informe o mês do prazo.";
  if (r.audience.mode === "escritorio") return "Escolha de quais clientes pedir.";
  return r.audience.mode === "clientes" && !r.audience.clientIds.length ? "Escolha ao menos um cliente." : null;
}

/** Dias antes do prazo em que o pedido aparece para o cliente. */
const LEAD_DAYS: Record<AskRecurrence, number> = { mensal: 10, trimestral: 15, anual: 45 };

/** Dia em que o pedido aparece: perto do prazo e nunca antes de o mês pedido acabar (o extrato do mês ainda não existe). */
export function askShowsOn(o: { competence: string; dueDate: string }, recurrence: AskRecurrence): string {
  const start = addDays(o.dueDate, -LEAD_DAYS[recurrence]);
  const end = competenceEnd(o.competence);
  const lastDay = dayKeyOf(Number(end.slice(0, 4)), Number(end.slice(5, 7)), daysInMonth(Number(end.slice(0, 4)), Number(end.slice(5, 7))));
  return o.dueDate > lastDay && start <= lastDay ? addDays(lastDay, 1) : start;
}

/** O mesmo pedido mensal, cliente e mês nunca duplica. */
export const ruleAskId = (ruleId: string, document: string, competence: string): string => `${ruleId}__${document}__${competence}`;

/** Meses de prazo que o planejador olha: o anual aparece com até 45 dias de antecedência. */
export const askWindow = (today: string): string[] => [-1, 0, 1, 2].map((i) => addMonths(monthOf(today), i));

/** Ninguém respondeu nem mudou: a regra ainda manda nele. */
export const isUntouchedAsk = (a: Pick<AppAsk, "status" | "fileIds" | "returned" | "edited">): boolean => a.status === "aberto" && !a.fileIds.length && !a.returned && !a.edited;

export type AskData = Omit<AppAsk, keyof BaseEntity> & { id: string };
export interface AskPlan {
  create: AskData[];
  update: AppAsk[];
  remove: string[];
}

export interface AskPlanInput {
  today: string;
  at: string;
  officeId: string;
  rules: readonly AskRule[];
  clients: readonly OfficeClient[];
  /** Quem tem acesso ao app. Cliente sem ninguém que veja a pasta não recebe pedido: ninguém leria. */
  people: readonly Pick<AppPerson, "clientIds" | "folders">[];
  /** Pedidos destas regras com prazo na janela (`askWindow`). */
  asks: readonly AppAsk[];
}

/** Clientes com alguém no app que vê esta pasta. */
export function reachedClients(people: AskPlanInput["people"], folder: string): Set<string> {
  return new Set(people.filter((p) => seesFolder(p, folder)).flatMap((p) => p.clientIds));
}

/**
 * Compara o que as regras pedem com o que existe. Prazo que já passou não vira pedido novo; pedido que alguém respondeu
 * ou mudou fica como está; o que a regra deixou de pedir (cliente saiu, regra pausada) sai, se ainda não venceu.
 */
export function planAsks({ today, at, officeId, rules, clients, people, asks }: AskPlanInput): AskPlan {
  const existing = new Map(asks.map((a) => [a.id, a]));
  const wanted = new Set<string>();
  const plan: AskPlan = { create: [], update: [], remove: [] };
  for (const rule of rules) {
    if (!rule.active) continue;
    const reached = reachedClients(people, rule.folder);
    const audience = audienceOf(rule.audience, clients).filter((c) => reached.has(c.id));
    for (const month of askWindow(today)) {
      const o = occurrenceIn({ recurrence: rule.recurrence, due: rule.due, goalDays: 0 }, month);
      if (!o || askShowsOn(o, rule.recurrence) > today) continue;
      const data = { title: rule.title, note: rule.note, folder: rule.folder, competence: o.competence, dueDate: o.dueDate, month: monthOf(o.dueDate) };
      for (const client of audience) {
        const id = ruleAskId(rule.id, client.document, o.competence);
        wanted.add(id);
        const current = existing.get(id);
        if (!current) {
          if (o.dueDate >= today) plan.create.push({ id, officeId, clientId: client.id, ruleId: rule.id, ...data, status: "aberto", fileIds: [], log: [{ at, byName: "AppInter", text: "Pedido criado" }] });
        } else if (isUntouchedAsk(current) && (Object.keys(data) as (keyof typeof data)[]).some((k) => current[k] !== data[k])) plan.update.push({ ...current, ...data });
      }
    }
  }
  plan.remove = asks.filter((a) => isUntouchedAsk(a) && a.dueDate >= today && !wanted.has(a.id)).map((a) => a.id);
  return plan;
}

// ---------------------------------------------------------------------------
// Sugestões prontas
// ---------------------------------------------------------------------------

export interface AskStarter {
  key: string;
  title: string;
  note: string;
  folder: string;
  recurrence: AskRecurrence;
  due: RoutineDue;
  regimes?: TaxRegime[];
  tags?: string[];
  /** Para quem, em palavras, na tela de sugestões. */
  audience: string;
}

const NEXT_MONTH = (day: number): RoutineDue => ({ kind: "dia", day, adjust: "postergar", monthsAfter: 1 });
const COMPANIES: TaxRegime[] = ["simples", "presumido", "real", "isento"];

/** O que todo escritório pede todo mês. O texto é o que o cliente lê: sem termo de contador. */
export const ASK_STARTERS: readonly AskStarter[] = [
  { key: "extrato", title: "Extrato bancário", note: "De todas as contas da empresa, do primeiro ao último dia do mês. Pode ser PDF ou OFX.", folder: "contabil", recurrence: "mensal", due: NEXT_MONTH(5), regimes: COMPANIES, audience: "Empresas" },
  { key: "notas_entrada", title: "Notas de compra e de serviços", note: "Notas do que a empresa comprou e dos serviços que contratou no mês.", folder: "fiscal", recurrence: "mensal", due: NEXT_MONTH(3), regimes: COMPANIES, audience: "Empresas" },
  { key: "despesas", title: "Contas e recibos pagos", note: "Aluguel, água, luz, internet, combustível e outros gastos da empresa. Pode ser foto.", folder: "contabil", recurrence: "mensal", due: NEXT_MONTH(5), regimes: COMPANIES, audience: "Empresas" },
  { key: "folha", title: "Informações para a folha", note: "Faltas, horas extras, férias, atestados, adiantamentos, admissões e demissões do mês.", folder: "pessoal", recurrence: "mensal", due: { kind: "dia", day: 25, adjust: "antecipar", monthsAfter: 0 }, tags: ["Tem folha"], audience: "Clientes com a etiqueta “Tem folha”" },
  { key: "faturamento_mei", title: "Quanto vendeu no mês", note: "O total das vendas e dos serviços do mês, com e sem nota.", folder: "fiscal", recurrence: "mensal", due: NEXT_MONTH(5), regimes: ["mei"], audience: "MEI" },
  { key: "irpf", title: "Documentos do Imposto de Renda", note: "Informes de rendimentos e de bancos, recibos de saúde e de escola, e a compra ou venda de bens no ano.", folder: "fiscal", recurrence: "anual", due: { kind: "dia", day: 31, adjust: "antecipar", month: 3, yearsAfter: 1 }, regimes: ["pessoa_fisica"], audience: "Pessoas físicas" },
];

/** O que se pede uma vez ou outra. Os que se repetem todo mês vêm das regras. */
export const ASK_ONCE: readonly Pick<AskStarter, "title" | "note" | "folder">[] = [
  { title: "Documentos do funcionário novo", note: "Carteira de trabalho, RG, CPF, comprovante de endereço, título de eleitor e, se tiver filhos, a certidão deles. Diga também o cargo, o salário e o dia em que começa.", folder: "pessoal" },
  { title: "Atestado ou aviso do funcionário", note: "Foto do atestado, do pedido de demissão ou do aviso, com a data.", folder: "pessoal" },
  { title: "Contrato social", note: "O contrato e a última alteração, com o registro da Junta Comercial.", folder: "societario" },
  { title: "Documento e endereço dos sócios", note: "RG ou CNH e um comprovante de endereço dos últimos três meses, de cada sócio.", folder: "societario" },
  { title: "Contrato de aluguel", note: "O contrato assinado do endereço da empresa.", folder: "societario" },
];

export const ruleFromStarter = (s: AskStarter): AskRuleInput => ({
  title: s.title,
  note: s.note,
  folder: s.folder,
  recurrence: s.recurrence,
  due: s.due,
  audience: { mode: "filtro", regimes: s.regimes ?? [], tags: s.tags ?? [], clientIds: [] },
});

export const emptyAskRule = (): AskRuleInput => ({ title: "", folder: GENERAL_FOLDER, recurrence: "mensal", due: NEXT_MONTH(5), audience: { mode: "filtro", regimes: [], tags: [], clientIds: [] } });

// ---------------------------------------------------------------------------
// Lembretes
// ---------------------------------------------------------------------------

/** Dias de lembrete, contados do prazo: antes, no dia e, atrasado, cada vez mais espaçado. */
const REMINDER_DAYS = [-2, 0, 2, 5, 10] as const;

/** Algum lembrete do pedido caiu entre a última avaliação e hoje? Assim, o dia que a varredura perder não se perde. */
export function askReminderDue(dueDate: string, since: string, today: string): boolean {
  return REMINDER_DAYS.some((n) => {
    const day = addDays(dueDate, n);
    return day > since && day <= today;
  });
}

/** Guia: um dia útil antes e no dia. */
export function payReminderDue(dueDate: string, since: string, today: string): boolean {
  return today <= dueDate && [addBusinessDays(dueDate, -1), dueDate].some((day) => day > since && day <= today);
}

/** Clientes que mais demoram: quantos pedidos do mês já foram respondidos, por cliente. */
export interface AskProgress {
  total: number;
  received: number;
  late: number;
}
export function askProgress(asks: readonly Pick<AppAsk, "status" | "dueDate" | "returned">[], today: string): AskProgress {
  const count = (test: (a: (typeof asks)[number]) => boolean) => asks.filter(test).length;
  return { total: asks.length, received: count((a) => a.status !== "aberto"), late: count((a) => a.status === "aberto" && a.dueDate < today) };
}

export const isAskMonth = (v: string | undefined): v is string => Boolean(v && isMonthKey(v));
