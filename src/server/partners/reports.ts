import "server-only";
/**
 * Portal do Contador — relatórios por e-mail (seção 8.3): quem recebe, o envio pedido na hora e a varredura diária. O
 * escritório vem sempre da sessão do parceiro (quem chama confere a permissão) ou da varredura.
 *
 * Um envio por pessoa e período: a varredura reserva cada envio na transação antes de chamar o provedor, então duas ao
 * mesmo tempo não mandam em dobro. O que falhou tenta de novo nos dias úteis seguintes (`isReportDay`).
 *
 * Privacidade: o relatório traz clientes do escritório. Ele vai só para o e-mail de quem tem vínculo ativo, com o que a
 * função dela vê, e não é gravado em lugar nenhum — nem na Central de comunicações, que a equipe Intercert lê (a resposta
 * ao e-mail também não vai para lá).
 */
import { COLLECTIONS } from "@/domain/types";
import { dateKey } from "@/lib/format";
import { REPORT_INFO, REPORT_KINDS, buildReport, isReportDay, reportPeriod, reportSubscriptionId, reportsToSend, sendIsPending, withSend, type ReportKind, type ReportSendStatus, type ReportSubscription } from "@/domain/partners/office-reports";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import type { PartnerMembership, PartnerOffice, PartnerUser } from "@/domain/partners/types";
import { getMyReport, loadReportData, reportReader } from "../accountant-portal/reports";
import { resolvePartnerPermissions } from "../auth/permissions";
import type { PartnerContext } from "../auth/partner-session";
import { BusinessError } from "../auth/error-classes";
import { docdb } from "../docdb";
import { col, createIfAbsent, getManyByIds, list, update } from "../db";
import { emitEvent } from "../events";
import { sendEmail, sendEmails } from "../integrations/providers";
import { isConnected } from "../integrations/status";
import { resolvePortalBaseUrl } from "../portal/service";
import { eachOffice, type OfficeRun } from "./each-office";
import { activeOfficePerson } from "./office-people";
import { reportEmail } from "./report-email";
import type { PartnerActor } from "./service";

const subscriptionRef = (id: string) => col(COLLECTIONS.partnerReportSubscriptions).doc(id);

/** Assinatura da pessoa naquele relatório (criada desligada na primeira vez). */
async function ensureSubscription(officeId: string, partnerUserId: string, kind: ReportKind, actorId: string): Promise<string> {
  const id = reportSubscriptionId(officeId, partnerUserId, kind);
  await createIfAbsent<ReportSubscription>(COLLECTIONS.partnerReportSubscriptions, id, { officeId, partnerUserId, kind, active: false, sends: [], updatedBy: actorId });
  return id;
}

/** Liga ou desliga um relatório para uma pessoa do escritório. */
export async function setReportSubscription(officeId: string, partnerUserId: string, kind: ReportKind, active: boolean, actor: PartnerActor): Promise<void> {
  await activeOfficePerson(officeId, partnerUserId);
  const id = await ensureSubscription(officeId, partnerUserId, kind, actor.id);
  await update<ReportSubscription>(COLLECTIONS.partnerReportSubscriptions, id, { active, updatedBy: actor.id });
  // A própria preferência não é ato de gestão; mudar a de outra pessoa é.
  if (partnerUserId === actor.id) return;
  await emitEvent({
    type: "partner.reports_changed",
    actor: { id: actor.id, name: actor.name },
    entity: { type: "partner_office", id: officeId },
    title: `Escritório ${active ? "ligou" : "desligou"} o ${REPORT_INFO[kind].label.toLowerCase()} de uma pessoa`,
    payload: { officeId, actorKind: actor.kind, kind, active, partnerUserId },
  });
}

const MANUAL_WAIT_MS = 60_000;

/** "Enviar para mim agora": o relatório da própria pessoa, com os dados deste momento. Não conta como o envio do período. */
export async function sendReportToMe(ctx: PartnerContext, kind: ReportKind, now: Date = new Date()): Promise<{ email: string }> {
  if (!isConnected("email")) throw new BusinessError("O envio de e-mail da Intercert ainda não está ligado. Suas escolhas ficam salvas.");
  const report = await getMyReport(ctx, kind, now);
  if (!report) throw new BusinessError("Não há nada a informar agora, por isso este e-mail não sairia.");
  const ref = subscriptionRef(await ensureSubscription(ctx.office.id, ctx.user.id, kind, ctx.user.id));
  await docdb.runTransaction(async (tx) => {
    const manualAt = (await tx.get(ref)).get("manualAt") as string | undefined;
    if (manualAt && now.getTime() - Date.parse(manualAt) < MANUAL_WAIT_MS) throw new BusinessError("Você acabou de pedir este e-mail. Confira a caixa de entrada e o spam antes de pedir outro.");
    tx.update(ref, { manualAt: now.toISOString() });
  });
  const result = await sendEmail({ to: ctx.user.email, ...reportEmail(report, await resolvePortalBaseUrl()), internal: true });
  if (!result.ok) throw new BusinessError("O e-mail não saiu agora. Tente de novo em um minuto.");
  return { email: ctx.user.email };
}

// ---------------------------------------------------------------------------
// Varredura diária
// ---------------------------------------------------------------------------

export interface ReportSweepResult extends OfficeRun {
  sent: number;
  /** Relatórios que não tinham nada a informar. */
  empty: number;
  /** Relatórios que o provedor não aceitou (tentam de novo). */
  refused: number;
  emailOff?: boolean;
}

/** Envia os relatórios do dia, escritório por escritório. */
export async function sweepReports(now: Date = new Date(), options: { deadline?: number; officeIds?: readonly string[] } = {}): Promise<ReportSweepResult> {
  const total = { sent: 0, empty: 0, refused: 0 };
  const nothing: ReportSweepResult = { offices: 0, failed: 0, pending: 0, ...total };
  if (!isConnected("email")) return { ...nothing, emailOff: true };
  const today = dateKey(now);
  if (!REPORT_KINDS.some((k) => isReportDay(k, today))) return nothing;
  const byOffice = new Map<string, ReportSubscription[]>();
  for (const s of await list<ReportSubscription>(COLLECTIONS.partnerReportSubscriptions, { where: [["active", "==", true]] })) {
    if (!options.officeIds || options.officeIds.includes(s.officeId)) byOffice.set(s.officeId, [...(byOffice.get(s.officeId) ?? []), s]);
  }
  const offices = [...(await getManyByIds<PartnerOffice>(COLLECTIONS.partnerOffices, [...byOffice.keys()])).values()].filter((o) => o.status === "ativo");
  const baseUrl = await resolvePortalBaseUrl();
  const run = await eachOffice("relatorios", offices, now, options.deadline, async (office) => {
    const r = await sendOfficeReports(office, byOffice.get(office.id)!, baseUrl, now);
    total.sent += r.sent;
    total.empty += r.empty;
    total.refused += r.refused;
    return r.sent + r.empty + r.refused > 0;
  });
  return { ...run, ...total };
}

async function sendOfficeReports(office: PartnerOffice, subscriptions: readonly ReportSubscription[], baseUrl: string | null, now: Date): Promise<Pick<ReportSweepResult, "sent" | "empty" | "refused">> {
  const today = dateKey(now);
  const out = { sent: 0, empty: 0, refused: 0 };
  const members = await list<PartnerMembership>(COLLECTIONS.partnerMemberships, { where: [["officeId", "==", office.id], ["status", "==", "ativo"]] });
  const people = await getManyByIds<PartnerUser>(COLLECTIONS.partnerUsers, members.map((m) => m.partnerUserId));
  const submodules = effectiveSubmodules(office.submodules);
  const wanted = members.flatMap((m) => {
    const person = people.get(m.partnerUserId);
    if (!person?.active) return [];
    const reader = reportReader(person.id, m.role, resolvePartnerPermissions({ id: person.id, role: m.role, extras: m.extras, submodules }));
    return reportsToSend(subscriptions.filter((s) => s.partnerUserId === person.id), today, now).map((s) => ({ id: s.id, kind: s.kind, period: reportPeriod(s.kind, today).key, to: person.email, reader }));
  });
  if (!wanted.length) return out;
  const data = await loadReportData({ officeId: office.id, partnerUserId: "sistema", role: "responsavel", submodules }, office, [...new Set(wanted.map((w) => w.kind))], wanted.map((w) => w.reader), now);
  const built = wanted.map((w) => ({ ...w, report: buildReport(w.kind, today, data, w.reader) }));

  /** Grava o resultado de cada envio. Ao reservar, pula o que outra varredura já pegou e o que a pessoa desligou. */
  const record = (items: typeof built, resultOf: (n: number) => { status: ReportSendStatus; error?: string }, reserving = false) =>
    docdb.runTransaction(async (tx) => {
      const snaps = await tx.getAll(...items.map((i) => subscriptionRef(i.id)));
      return items.filter((item, n) => {
        const current = snaps[n].data() as unknown as ReportSubscription | undefined;
        if (!current || (reserving && (!current.active || !sendIsPending(current.sends, item.period, now)))) return false;
        const { status, error } = resultOf(n);
        const at = now.toISOString();
        tx.update(snaps[n].ref, { sends: withSend(current.sends, item.period, status, at, error), updatedAt: at });
        return true;
      });
    });

  const reserved = await record(built, (n) => ({ status: built[n].report ? "enviando" : "vazio" }), true);
  const outgoing = reserved.filter((i) => i.report);
  out.empty = reserved.length - outgoing.length;
  if (!outgoing.length) return out;
  const results = await sendEmails(outgoing.map((i) => ({ to: i.to, ...reportEmail(i.report!, baseUrl) })));
  await record(outgoing, (n) => {
    const r = results[n];
    return r.ok ? { status: "enviado" } : { status: "falhou", error: r.error };
  });
  out.sent = results.filter((r) => r.ok).length;
  out.refused = results.length - out.sent;
  return out;
}
