import "server-only";
/**
 * Portal do Contador — cobrança do que o cliente deve ao escritório (seção 8.6). O escritório manda pelo WhatsApp uma
 * mensagem com um link; a página mostra o que está em aberto e o Pix, direto para a chave do escritório. No app
 * (AppInter), a mesma lista aparece em "Para pagar". Ninguém além do escritório dá baixa: o cliente só avisa que pagou.
 *
 * O endereço vale por 60 dias e só mostra o que aquele cliente deve. O banco guarda o hash do token, nunca o token.
 */
import { COLLECTIONS } from "@/domain/types";
import { dateKey } from "@/lib/format";
import { addDays } from "@/domain/partners/bank-calendar";
import { CHARGE_LINK_DAYS, chargeItems, chargeMessage, chargePath, chargeView, payeeOf, type ChargeLink, type ChargePayee, type ChargeView } from "@/domain/partners/office-charges";
import type { ClientApp } from "@/domain/partners/client-app";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { changeEntry, isTold, type FinanceEntry, type FinanceSettings } from "@/domain/partners/office-finance";
import type { PartnerOffice } from "@/domain/partners/types";
import { ORG_ID, col, getById, list, orgQuery } from "../db";
import { docdb } from "../docdb";
import { BusinessError } from "../auth/error-classes";
import { generatePortalToken, hashPortalToken, portalLinkIdFor } from "../portal/token";
import { appOf } from "./client-app";
import { appModuleOn } from "./client-app-asks";
import { contextOf, entriesWhere, financeClient, financeOn, inFinance, saveEntry } from "./finance";
import type { PartnerActor } from "./service";

const LINKS = COLLECTIONS.partnerFinanceLinks;

export interface Charge {
  message: string;
  /** WhatsApp do cadastro. */
  phone?: string;
  /** A mensagem leva o link de pagamento; false = falta a chave Pix. */
  withPix: boolean;
}

/**
 * Prepara a cobrança de tudo o que o cliente deve agora e anota em cada conta. O que ele já avisou que pagou fica de fora
 * até alguém conferir. `baseUrl`: null = sem endereço, sem link.
 */
export async function chargeClient(office: Pick<PartnerOffice, "id" | "name">, clientId: string, actor: PartnerActor, baseUrl: string | null, now: Date = new Date()): Promise<Charge> {
  const client = await financeClient(office.id, clientId);
  const token = generatePortalToken();
  return inFinance(office.id, actor, now, async (w) => {
    const owed = chargeItems(await entriesWhere(w, ["clientId", "==", clientId], ["open", "==", true]), clientId, w.today);
    const items = owed.filter((e) => !isTold(e));
    if (!items.length) throw new BusinessError(owed.length ? "O cliente avisou que já pagou. Confira no extrato e dê baixa ou, se não achar, marque “Não achei” na conta." : "Este cliente não tem conta em aberto para cobrar agora.");
    const withPix = Boolean(w.settings.pix && baseUrl);
    for (const e of items) {
      const result = changeEntry(e, { kind: "cobrar" }, contextOf(w));
      if ("error" in result) throw new BusinessError(result.error);
      saveEntry(w, result.entry);
    }
    if (withPix) {
      const link: Omit<ChargeLink, "id"> = { organizationId: ORG_ID, officeId: office.id, clientId, expiresOn: addDays(w.today, CHARGE_LINK_DAYS), createdBy: actor.id, createdByName: actor.name, createdAt: w.at, updatedAt: w.at };
      w.tx.set(col(LINKS).doc(hashPortalToken(token)), link);
    }
    return { message: chargeMessage({ officeName: office.name, contactName: client.contactName, items, url: withPix ? `${baseUrl}${chargePath(token)}` : undefined, today: w.today }), phone: client.phone, withPix };
  });
}

export interface OpenCharge extends ChargeView {
  officeName: string;
  clientName: string;
  /** Ausente = o escritório tirou a chave Pix. */
  payee?: ChargePayee;
  /** O app do escritório, se há: a página usa a cor, a logo e o WhatsApp dele. */
  app?: ClientApp;
}

/** O que o endereço mostra, na situação de agora. Inexistente, vencido ou de escritório sem o módulo: null, sem dizer qual. */
export async function openCharge(token: string, now: Date = new Date()): Promise<OpenCharge | null> {
  const today = dateKey(now);
  const id = portalLinkIdFor(token);
  const link = id ? await getById<ChargeLink>(LINKS, id) : null;
  if (!link || link.expiresOn < today) return null;
  const [office, client, settings, open] = await Promise.all([
    getById<PartnerOffice>(COLLECTIONS.partnerOffices, link.officeId),
    getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, link.clientId),
    getById<FinanceSettings>(COLLECTIONS.partnerFinanceSettings, link.officeId),
    list<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, { where: [["officeId", "==", link.officeId], ["clientId", "==", link.clientId], ["open", "==", true]] }),
  ]);
  if (!office || !financeOn(office) || client?.officeId !== office.id) return null;
  const app = appModuleOn(office) ? await appOf(office.id) : null;
  return { officeName: office.name, clientName: client.tradeName, payee: payeeOf(settings?.pix), app: app ?? undefined, ...chargeView(chargeItems(open, client.id, today), { clientName: client.tradeName, pix: settings?.pix, today }) };
}

/** O cliente, pelo app, avisa que pagou uma ou mais contas, ou desfaz o aviso. `clientIds`: as empresas dele. */
export async function tellPayment(officeId: string, clientIds: readonly string[], entryIds: readonly string[], paid: boolean, by: { id: string; name: string }, now: Date = new Date()): Promise<void> {
  await inFinance(officeId, { kind: "cliente", ...by }, now, async (w) => {
    const open = w.settings.inApp ? await entriesWhere(w, ["clientId", "in", [...clientIds]], ["open", "==", true]) : [];
    // A que o escritório acabou de baixar não impede o aviso das outras.
    const mine = open.filter((e) => entryIds.includes(e.id));
    if (!mine.length) throw new BusinessError("Esta conta não está mais em aberto. Atualize a página.");
    for (const entry of mine) {
      const result = changeEntry(entry, { kind: "avisar", paid }, contextOf(w));
      if ("error" in result) throw new BusinessError(result.error);
      saveEntry(w, result.entry);
    }
  });
}

const MAX_CLEANUP = 2_000;
/** Apaga os links vencidos. */
export async function sweepChargeLinks(now: Date = new Date()): Promise<number> {
  const { docs } = await orgQuery(LINKS).where("expiresOn", "<", dateKey(now)).select("expiresOn").limit(MAX_CLEANUP).get();
  const batch = docdb.batch();
  for (const d of docs) batch.delete(col(LINKS).doc(d.id));
  if (docs.length) await batch.commit();
  return docs.length;
}
