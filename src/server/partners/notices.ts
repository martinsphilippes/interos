import "server-only";
/**
 * Avisos do Portal do Contador (docs/portal-contador/03-especificacao.md, seção 7.5; decisão D-A5): o aviso vai para
 * cada pessoa do escritório que pode ver o assunto (vínculo ativo; a chave da tela que trata o assunto, pela função, pelo
 * que foi liberado à pessoa e pelos submódulos do escritório) e para o escritório, por e-mail ao endereço do cadastro. O que
 * mexe com o destino do dinheiro (`people`) vai também ao e-mail de cada pessoa.
 *
 * Idempotente por evento: o aviso tem id determinístico por evento e pessoa (createIfAbsent) e o e-mail, por evento
 * (`sendOrRecord` com id) — repetir o evento, o handler ou a varredura não duplica nada. Escritório que não está ativo
 * não recebe aviso.
 */
import { createIfAbsent, getById, getManyByIds, list } from "@/server/db";
import { sendOrRecord } from "@/server/integrations/communications";
import { resolvePartnerPermissions } from "@/server/auth/permissions";
import { resolvePortalBaseUrl } from "@/server/portal/service";
import { COLLECTIONS } from "@/domain/types";
import type { PermissionKey } from "@/domain/permissions";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import { NOTICE_REQUIRED_KEY, noticeId } from "@/domain/partners/notices";
import type { PartnerMembership, PartnerNotice, PartnerNoticeKind, PartnerOffice, PartnerUser } from "@/domain/partners/types";

const SYSTEM = { id: "system", name: "INTEROS" };

export interface OfficeNoticeInput {
  officeId: string;
  kind: PartnerNoticeKind;
  title: string;
  body?: string;
  /** Tela do portal que trata o assunto (caminho, sem domínio). */
  href: string;
  entity?: { type: string; id: string };
  /** Chave do evento de origem (um aviso por evento e pessoa; um e-mail por evento). */
  eventKey: string;
  /** Só a estas pessoas, das que podem ver o assunto. Ausente = a todas elas. */
  only?: (member: PartnerMembership) => boolean;
  /** E-mail ao escritório; null = só o aviso no portal (ex.: licenças, que vão num resumo diário à parte). `people`: também a cada pessoa avisada. */
  email?: { subject: string; text: string; people?: boolean } | null;
}

export interface OfficeNoticeResult {
  /** Pessoas avisadas (as que podem ver o assunto). */
  recipients: string[];
  /** Avisos criados nesta chamada (0 quando o evento já tinha sido avisado). */
  created: number;
  /** Algum e-mail foi registrado nesta chamada. */
  emailed: boolean;
}

const none: OfficeNoticeResult = { recipients: [], created: 0, emailed: false };

/** Pessoas do escritório (vínculo ativo) que podem ver o assunto do aviso. */
export async function noticeRecipients(office: PartnerOffice, kind: PartnerNoticeKind): Promise<PartnerMembership[]> {
  const members = await list<PartnerMembership>(COLLECTIONS.partnerMemberships, { where: [["officeId", "==", office.id], ["status", "==", "ativo"]] });
  const submodules = effectiveSubmodules(office.submodules);
  const key = NOTICE_REQUIRED_KEY[kind] as PermissionKey;
  return members.filter((m) => m.officeId === office.id && m.status === "ativo" && resolvePartnerPermissions({ role: m.role, extras: m.extras, submodules }).has(key));
}

/** Avisa o escritório: um aviso por pessoa que pode ver o assunto e, havendo, um e-mail ao endereço do escritório. */
export async function noticeOffice(input: OfficeNoticeInput): Promise<OfficeNoticeResult> {
  const office = await getById<PartnerOffice>(COLLECTIONS.partnerOffices, input.officeId);
  if (!office || office.status !== "ativo") return none;
  const recipients = (await noticeRecipients(office, input.kind)).filter((m) => !input.only || input.only(m));
  // Ninguém do escritório pode ver o assunto (submódulo desligado, por exemplo): nem aviso nem e-mail.
  if (recipients.length === 0) return none;
  let created = 0;
  for (const m of recipients) {
    const r = await createIfAbsent<PartnerNotice>(COLLECTIONS.partnerNotices, noticeId(input.eventKey, m.partnerUserId), {
      officeId: office.id,
      partnerUserId: m.partnerUserId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      href: input.href,
      entityType: input.entity?.type,
      entityId: input.entity?.id,
      eventKey: input.eventKey,
    });
    if (r.created) created++;
  }
  const ids = recipients.map((m) => m.partnerUserId);
  let emailed = false;
  if (input.email) {
    const { subject, text, people } = input.email;
    emailed = await emailOffice(office, input.eventKey, input.kind, subject, text, input.href);
    const users = people ? [...(await getManyByIds<PartnerUser>(COLLECTIONS.partnerUsers, ids)).values()] : [];
    // O endereço do escritório costuma ser o de um deles: um e-mail só.
    for (const p of users) if (p.active && p.email.toLowerCase() !== office.email?.toLowerCase()) emailed = (await emailTo(office, p.email, `${input.eventKey}_${p.id}`, input.kind, subject, text, input.href)) || emailed;
  }
  return { recipients: ids, created, emailed };
}

/** E-mail ao escritório (um por evento). Sem endereço no cadastro, nada sai; sem provedor, fica registrado na Central. */
export const emailOffice = async (office: PartnerOffice, eventKey: string, kind: PartnerNoticeKind | "resumo", subject: string, text: string, href: string): Promise<boolean> =>
  office.email ? emailTo(office, office.email, eventKey, kind, subject, text, href) : false;

async function emailTo(office: PartnerOffice, to: string, key: string, kind: PartnerNoticeKind | "resumo", subject: string, text: string, href: string): Promise<boolean> {
  const base = await resolvePortalBaseUrl();
  const link = base ? `${base}${href}` : href;
  const r = await sendOrRecord({
    channel: "email",
    to,
    subject,
    text: `${text}\n\nVeja no Portal do Contador: ${link}\n\nIntercert`,
    id: `pnt_email_${key.replace(/[^A-Za-z0-9_-]/g, "_")}`,
    entity: { type: "partner_office", id: office.id },
    templateKey: `portal_contador_${kind}`,
    actor: SYSTEM,
    respectOptOut: false,
    whenNotConnected: "nao_enviada",
  });
  return r.created;
}
