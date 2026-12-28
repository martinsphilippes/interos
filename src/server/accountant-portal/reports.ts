/**
 * Portal do Contador — relatórios por e-mail (seção 8.3): os dados do escritório que entram neles (a mesma leitura das
 * telas, para os números não divergirem), o que cada pessoa pode ver e a tela Relatórios.
 */
import { COLLECTIONS } from "@/domain/types";
import { dateKey } from "@/lib/format";
import type { EffectivePermissions } from "@/domain/permissions";
import { monthOf } from "@/domain/partners/bank-calendar";
import {
  REPORT_KINDS,
  buildReport,
  nextSendDay,
  reportHasSource,
  reportPeriod,
  sendStatusAt,
  type OfficeReport,
  type ReportData,
  type ReportKind,
  type ReportReader,
  type ReportSendStatus,
  type ReportSubscription,
} from "@/domain/partners/office-reports";
import { PARTNER_ROLE_LABELS, type PartnerOffice, type PartnerRole } from "@/domain/partners/types";
import type { PartnerContext } from "../auth/partner-session";
import { resolvePartnerPermissions } from "../auth/permissions";
import { isConnected } from "../integrations/status";
import { reportEmail } from "../partners/report-email";
import { resolvePortalBaseUrl } from "../portal/service";
import { getOfficeCertificates } from "./certificates";
import { getOfficeCommissions } from "./commissions";
import { getReportFinance } from "./finance";
import { getOfficeLicenses } from "./licenses";
import { listOfficePeople, listOwn, scopeOf, type PortalScope } from "./scope";
import { activePeople, getReportTasks } from "./tasks";

/** O que a pessoa vê no relatório: as mesmas permissões das telas. O operador recebe as próprias tarefas. */
export function reportReader(partnerUserId: string, role: PartnerRole, permissions: EffectivePermissions): ReportReader {
  return {
    id: partnerUserId,
    tasks: !permissions.has("contador.tarefas.ver") ? null : role === "operador" ? "proprias" : "escritorio",
    team: permissions.has("contador.tarefas.equipe.ver"),
    certificates: permissions.has("contador.certificados.ver"),
    licenses: permissions.has("contador.licencas.ver"),
    commissions: permissions.has("contador.comissoes.ver"),
    finance: permissions.has("contador.financeiro.ver"),
  };
}

/** Lê do escritório só o que os leitores dados podem ver nos relatórios pedidos. */
export async function loadReportData(scope: PortalScope, office: Pick<PartnerOffice, "name" | "licenseWindowDays">, kinds: readonly ReportKind[], readers: readonly ReportReader[], now: Date): Promise<ReportData> {
  const today = dateKey(now);
  const periods = kinds.map((k) => reportPeriod(k, today));
  // O do dia só fala de tarefas.
  const full = kinds.some((k) => k !== "dia");
  const closed = kinds.includes("mes") ? monthOf(reportPeriod("mes", today).back!.from) : undefined;
  const team = await activePeople(scope);
  const [tasks, certificates, licenses, commissions, finance] = await Promise.all([
    readers.some((r) => r.tasks) ? getReportTasks(scope, periods, team) : [],
    full && readers.some((r) => r.certificates) ? getOfficeCertificates(scope, now).then((c) => c.rows) : [],
    full && readers.some((r) => r.licenses) ? getOfficeLicenses(scope, office.licenseWindowDays, now).then((l) => l.rows) : [],
    full && readers.some((r) => r.commissions) ? getOfficeCommissions(scope).then((c) => c.rows.map((r) => ({ group: r.group, amount: r.amount, paidOn: r.paidAt ? dateKey(r.paidAt) : undefined }))) : [],
    full && readers.some((r) => r.finance) ? getReportFinance(scope, closed, now) : undefined,
  ]);
  return { officeName: office.name, people: new Map(team.map((p) => [p.id, p.name])), tasks, certificates, licenses, commissions, finance };
}

/** Relatório da própria pessoa com os dados de agora; null quando não há nada a informar. */
export async function getMyReport(ctx: PartnerContext, kind: ReportKind, now: Date = new Date()): Promise<OfficeReport | null> {
  const reader = reportReader(ctx.user.id, ctx.role, ctx.permissions);
  return buildReport(kind, dateKey(now), await loadReportData(scopeOf(ctx), ctx.office, [kind], [reader], now), reader);
}

export interface ReportPersonView {
  id: string;
  name: string;
  /** Função e o que chega para ela. */
  gets: string;
  /** Relatórios ligados. */
  on: ReportKind[];
  /** Relatórios que têm o que dizer à função dela, com os módulos do escritório. */
  available: ReportKind[];
}

export interface ReportHistoryRow {
  id: string;
  kind: ReportKind;
  personName: string;
  at: string;
  status: ReportSendStatus;
}

export interface ReportsPage {
  /** O envio de e-mail do INTEROS está ligado. */
  emailOn: boolean;
  me: ReportPersonView;
  /** As outras pessoas (só para quem define quem recebe). */
  others: ReportPersonView[];
  next: Record<ReportKind, string>;
  history: ReportHistoryRow[];
  preview: { subject: string; html: string } | null;
}

const MAX_HISTORY = 15;

/** O que chega para cada função, com e sem o financeiro do escritório. */
const GETS: Record<PartnerRole, { base: string; finance?: string; noFinance?: string }> = {
  responsavel: { base: "o escritório inteiro" },
  operador: { base: "as próprias tarefas", finance: " e o financeiro" },
  consulta: { base: "o escritório, sem a equipe", noFinance: " nem o financeiro" },
};

/** Tela Relatórios: quem recebe o quê, a prévia do relatório escolhido e os últimos envios. */
export async function getReportsPage(ctx: PartnerContext, kind: ReportKind, options: { all: boolean }, now: Date = new Date()): Promise<ReportsPage> {
  const scope = scopeOf(ctx);
  const today = dateKey(now);
  const [people, subscriptions, report, baseUrl] = await Promise.all([
    options.all ? listOfficePeople(scope, ["ativo"]) : [{ membership: ctx.membership, person: ctx.user }],
    listOwn<ReportSubscription>(COLLECTIONS.partnerReportSubscriptions, scope, options.all ? [] : [["partnerUserId", "==", ctx.user.id]]),
    getMyReport(ctx, kind, now),
    resolvePortalBaseUrl(),
  ]);
  const views = people
    .map(({ membership: { role, extras }, person }): ReportPersonView => {
      const on = new Set(subscriptions.filter((s) => s.active && s.partnerUserId === person.id).map((s) => s.kind));
      const reader = reportReader(person.id, role, resolvePartnerPermissions({ id: person.id, role, extras, submodules: ctx.submodules }));
      const gets = GETS[role];
      return {
        id: person.id,
        name: person.name,
        gets: reader.tasks ? `${PARTNER_ROLE_LABELS[role]}: ${gets.base}${(reader.finance ? gets.finance : ctx.submodules.has("financeiro-escritorio") && gets.noFinance) || ""}` : PARTNER_ROLE_LABELS[role],
        on: REPORT_KINDS.filter((k) => on.has(k)),
        available: REPORT_KINDS.filter((k) => reportHasSource(k, reader)),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const names = new Map(views.map((p) => [p.id, p.name]));
  const history = subscriptions
    .flatMap((s) => s.sends.map(({ period, at, status }): ReportHistoryRow => ({ id: `${s.id}:${period}`, kind: s.kind, personName: names.get(s.partnerUserId) ?? "Pessoa que saiu", at, status: sendStatusAt({ status, at }, now) })))
    .sort((a, b) => b.at.localeCompare(a.at) || a.personName.localeCompare(b.personName, "pt-BR"))
    .slice(0, MAX_HISTORY);
  const mine = subscriptions.filter((s) => s.partnerUserId === ctx.user.id);
  const email = report ? reportEmail(report, baseUrl) : null;
  return {
    emailOn: isConnected("email"),
    me: views.find((p) => p.id === ctx.user.id)!,
    others: views.filter((p) => p.id !== ctx.user.id),
    next: Object.fromEntries(REPORT_KINDS.map((k) => [k, nextSendDay(k, mine.filter((s) => s.active || s.kind === k), today)])) as Record<ReportKind, string>,
    history,
    preview: email ? { subject: email.subject, html: email.html } : null,
  };
}

/** A Visão geral convida quem ainda não recebe nenhum relatório e tem o que receber. */
export async function shouldInviteToReports(ctx: PartnerContext): Promise<boolean> {
  const reader = reportReader(ctx.user.id, ctx.role, ctx.permissions);
  if (!REPORT_KINDS.some((k) => reportHasSource(k, reader))) return false;
  const own = await listOwn<ReportSubscription>(COLLECTIONS.partnerReportSubscriptions, scopeOf(ctx), [["partnerUserId", "==", ctx.user.id]]);
  return !own.some((s) => s.active);
}
