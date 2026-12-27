import "server-only";
/**
 * AppInter — avisos (seção 8.5). Para a pessoa do cliente, UM canal por vez: o aparelho, se ela aceitou avisos; senão, o
 * e-mail. Para a equipe do escritório, o sino do portal, só para quem cuida daquele cliente naquele departamento: o aviso
 * que chega a todos não é de ninguém.
 */
import { COLLECTIONS, type BaseEntity } from "@/domain/types";
import { appIconPath, appPath, type AppPerson, type ClientApp } from "@/domain/partners/client-app";
import { isDepartment } from "@/domain/partners/office-drive";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { noticeId } from "@/domain/partners/notices";
import type { PartnerNotice, PartnerNoticeKind, PartnerOffice } from "@/domain/partners/types";
import { col, create, orgQuery, txGetOwn } from "../db";
import { docdb } from "../docdb";
import { sendEmails } from "../integrations/providers";
import { isConnected } from "../integrations/status";
import { pushPublicKey, sendPush } from "../integrations/web-push";
import { resolvePortalBaseUrl } from "../portal/service";
import { appEmail } from "./client-app-mail";
import { noticeRecipients } from "./notices";

/** Aviso para uma pessoa do cliente. */
export interface PersonMessage {
  person: AppPerson;
  title: string;
  /** Linha vazia fica de fora: nem todo aviso tem prazo, detalhe ou empresa a dizer. */
  lines: readonly string[];
  /** Tela do app que trata o assunto, a partir de `/app/<endereço>`. */
  path: string;
  button: string;
  /** Um aviso novo com a mesma etiqueta toma o lugar do anterior no aparelho. */
  tag?: string;
}

export interface Told {
  pushed: number;
  emailed: number;
}

/** Pessoas avisadas ao mesmo tempo. */
const PUSH_AT_ONCE = 20;
const FOOTER = "Você recebe este aviso porque tem acesso ao aplicativo do escritório. Para receber no celular em vez do e-mail, ligue os avisos em Conta, no aplicativo.";

/** Avisa cada pessoa. Quem não tem aparelho com aviso nem e-mail vê ao abrir o app. Falha de envio não lança. */
export async function tellPeople(app: ClientApp, office: Pick<PartnerOffice, "email">, messages: readonly PersonMessage[]): Promise<Told> {
  const base = messages.length ? await resolvePortalBaseUrl() : null;
  if (!base) return { pushed: 0, emailed: 0 };
  const key = pushPublicKey();
  const push = async ({ person, title, lines, path, tag }: PersonMessage): Promise<boolean> => {
    const devices = (person.devices ?? []).filter((d) => d.key === key);
    const message = { title, body: lines.filter(Boolean).join("\n"), url: appPath(app.id, path), icon: appIconPath(app, "192"), tag };
    const results = await Promise.all(devices.map((d) => sendPush(d, message, base)));
    const gone = devices.filter((_, i) => results[i] === "sumiu").map((d) => d.endpoint);
    if (gone.length) await forgetDevices(person.id, gone);
    return results.includes("enviado");
  };
  const pushed: boolean[] = [];
  for (let i = 0; i < messages.length; i += PUSH_AT_ONCE) pushed.push(...(await Promise.all(messages.slice(i, i + PUSH_AT_ONCE).map(push))));
  const rest = messages.filter((m, i) => !pushed[i] && m.person.email);
  const sent =
    rest.length && isConnected("email")
      ? await sendEmails(rest.map((m) => appEmail(app, m.person.email!, { subject: m.title, title: m.title, lines: m.lines.filter(Boolean), button: { label: m.button, url: `${base}${appPath(app.id, m.path)}` }, footer: FOOTER }, office.email)))
      : [];
  return { pushed: pushed.filter(Boolean).length, emailed: sent.filter((r) => r.ok).length };
}

/** Aparelhos que cancelaram a inscrição. */
async function forgetDevices(personId: string, endpoints: readonly string[]) {
  const ref = col(COLLECTIONS.partnerAppPeople).doc(personId);
  await docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, ref);
    if (snap) tx.update(ref, { devices: ((snap.get("devices") as AppPerson["devices"]) ?? []).filter((d) => !endpoints.includes(d.endpoint)) });
  });
}

// ---------------------------------------------------------------------------
// Equipe do escritório
// ---------------------------------------------------------------------------

export interface DepartmentNotice {
  kind: PartnerNoticeKind;
  /** O mesmo assunto tem sempre o mesmo aviso, que volta a ficar por ler a cada novidade. */
  eventKey: string;
  title: string;
  body?: string;
  href: string;
  client: Pick<OfficeClient, "id" | "owners">;
  /** Departamento ou pasta do assunto. */
  folder: string;
  /** Pessoa que já cuida do assunto (a solicitação que tem responsável). */
  assigneeId?: string;
}

/**
 * Avisa quem cuida: o responsável do assunto, senão o do departamento naquele cliente e, sem nenhum, os responsáveis pelo
 * escritório. Pasta própria do escritório não tem dono: vai para os responsáveis.
 */
export async function noticeDepartment(office: PartnerOffice, n: DepartmentNotice, now: Date = new Date()): Promise<number> {
  const able = (await noticeRecipients(office, n.kind)).filter((m) => m.role !== "consulta");
  const owner = [n.assigneeId, isDepartment(n.folder) ? n.client.owners?.[n.folder] : undefined].find((id) => able.some((m) => m.partnerUserId === id));
  const at = now.toISOString();
  const to = owner ? able.filter((m) => m.partnerUserId === owner) : able.filter((m) => m.role === "responsavel");
  for (const m of to) {
    await create<PartnerNotice & BaseEntity>(
      COLLECTIONS.partnerNotices,
      { officeId: office.id, partnerUserId: m.partnerUserId, kind: n.kind, title: n.title, body: n.body, href: n.href, entityType: "partner_office_client", entityId: n.client.id, eventKey: n.eventKey, createdAt: at, updatedAt: at },
      noticeId(n.eventKey, m.partnerUserId),
    );
  }
  return to.length;
}

/** O assunto foi tratado: os avisos dele deixam de pedir atenção de quem não o abriu. */
export async function settleNotices(officeId: string, eventKey: string, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  const { docs } = await orgQuery(COLLECTIONS.partnerNotices, [["officeId", "==", officeId], ["eventKey", "==", eventKey]]).get();
  const batch = docdb.batch();
  for (const d of docs) if (!d.get("readAt")) batch.update(d.ref, { readAt: at, updatedAt: at });
  await batch.commit();
}
