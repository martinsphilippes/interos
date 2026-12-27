/** Portal do Contador — AppInter: o que foi para o app e o que os clientes mandaram (seção 8.5). */
import { COLLECTIONS } from "@/domain/types";
import { addMonths, monthOf } from "@/domain/partners/bank-calendar";
import { appPath, paymentState, type PaymentState } from "@/domain/partners/client-app";
import { DOC_VIEWS, contactFor, documentMessage, inDocView, type ClientAccess, type DocView } from "@/domain/partners/client-app-office";
import { whatsappMessageHref, type DriveFile, type PaymentInfo } from "@/domain/partners/office-drive";
import { resolvePortalBaseUrl } from "../portal/service";
import type { AppHome } from "./client-app";
import { driveRows, outside, type DriveRow } from "./drive";
import { fieldsOwn, getManyOwn, type PortalScope } from "./scope";

/** Um arquivo que está no app. */
export interface AppDocRow extends DriveRow {
  access: ClientAccess;
  fromClient: boolean;
  /** Vencimento, valor e código da guia, como o cliente vê. */
  info: PaymentInfo;
  pay: PaymentState | null;
  paidAt?: string;
  paidByName?: string;
  seenAt?: string;
  seenByName?: string;
  /** Conversa do WhatsApp avisando que o documento está no app; só no que ninguém abriu. */
  tell?: string;
}

export const DOCS_PAGE_SIZE = 50;
/** Sem cliente escolhido, só os envios dos últimos meses: a tela não relê o acervo inteiro. */
export const DOCS_MONTHS = 3;

export interface DocsPage {
  rows: AppDocRow[];
  total: number;
  page: number;
  /** Com o filtro de cliente. */
  counts: Record<DocView, number>;
}

export async function listAppDocs(scope: PortalScope, home: AppHome, query: { view: DocView; clientId?: string; page: number }): Promise<DocsPage> {
  const months = Array.from({ length: DOCS_MONTHS }, (_, i) => addMonths(monthOf(home.today), -i));
  const found = await fieldsOwn<DriveFile, "app" | "fromClient" | "completedAt">(
    COLLECTIONS.partnerFiles,
    scope,
    [["inApp", "==", true], ["status", "==", "ativo"], ...(query.clientId ? [["clientId", "==", query.clientId] as ["clientId", "==", string]] : [["sentMonth", "in", months] as ["sentMonth", "in", string[]]]), ...outside(home.hidden)],
    ["app", "fromClient", "completedAt"],
  );
  const at = (f: (typeof found)[number]) => (f.fromClient ? f.completedAt : f.app?.at) ?? "";
  const shown = found
    .filter((f) => inDocView(f, query.view, home.today))
    // A guia que vence antes vem primeiro; nas outras visões, o mais novo.
    .sort((a, b) => (query.view === "a-pagar" ? (a.app?.dueDate ?? "").localeCompare(b.app?.dueDate ?? "") : at(b).localeCompare(at(a))) || a.id.localeCompare(b.id));
  const page = Math.min(Math.max(1, Math.trunc(query.page)), Math.max(1, Math.ceil(shown.length / DOCS_PAGE_SIZE)));
  const files = await getManyOwn<DriveFile>(
    COLLECTIONS.partnerFiles,
    scope,
    shown.slice((page - 1) * DOCS_PAGE_SIZE, page * DOCS_PAGE_SIZE).map((f) => f.id),
  );
  return {
    rows: await docRows(home, files),
    total: shown.length,
    page,
    counts: Object.fromEntries(DOC_VIEWS.map((v) => [v, found.filter((f) => inDocView(f, v, home.today)).length])) as Record<DocView, number>,
  };
}

async function docRows(home: AppHome, files: readonly DriveFile[]): Promise<AppDocRow[]> {
  const base = await resolvePortalBaseUrl();
  const access = new Map(home.clients.map((c) => [c.id, c.access]));
  const records = new Map(home.records.map((c) => [c.id, c]));
  return driveRows(files, home).map((row, i) => {
    const f = files[i];
    const to = contactFor(home.people, f, records.get(f.clientId ?? ""));
    const waiting = !f.fromClient && !f.app?.seenAt && home.app && base;
    return {
      ...row,
      access: access.get(f.clientId ?? "") ?? "sem",
      fromClient: Boolean(f.fromClient),
      info: { dueDate: f.app?.dueDate, amount: f.app?.amount, payCode: f.app?.payCode },
      pay: paymentState(f.app, home.today),
      paidAt: f.app?.paidAt,
      paidByName: f.app?.paidByName,
      seenAt: f.app?.seenAt,
      seenByName: f.app?.seenByName,
      tell: waiting ? whatsappMessageHref(to.phone, documentMessage({ appName: home.app!.name, personName: to.name, url: `${base}${appPath(home.app!.slug, `/documentos/${f.id}`)}`, today: home.today }, f)) : undefined,
    };
  });
}
