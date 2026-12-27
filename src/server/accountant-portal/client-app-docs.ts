/** Portal do Contador — AppInter: o que foi para o app e o que os clientes mandaram (seção 8.5). */
import { COLLECTIONS } from "@/domain/types";
import { addMonths, monthOf } from "@/domain/partners/bank-calendar";
import { appPath } from "@/domain/partners/client-app";
import { DOC_VIEWS, contactFor, documentMessage, inDocView, stillOpenFor, type ClientAccess, type DocView } from "@/domain/partners/client-app-office";
import { whatsappMessageHref, type DriveFile } from "@/domain/partners/office-drive";
import type { AppHome } from "./client-app";
import { driveRows, outside, type DriveRow } from "./drive";
import { fieldsOwn, getManyOwn, type PortalScope } from "./scope";

/** Um arquivo que está no app. */
export interface AppDocRow extends DriveRow {
  access: ClientAccess;
  /** Conversa do WhatsApp avisando que o documento está no app; só no que ninguém abriu, para quem publica. */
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

export async function listAppDocs(scope: PortalScope, home: AppHome, query: { view: DocView; clientId?: string; page: number; /** Quem publica recebe o aviso pronto: ele leva o celular do cliente. */ tell: boolean }): Promise<DocsPage> {
  const months = Array.from({ length: DOCS_MONTHS }, (_, i) => addMonths(monthOf(home.today), -i));
  const found = await fieldsOwn<DriveFile, "clientId" | "app" | "fromClient" | "completedAt">(
    COLLECTIONS.partnerFiles,
    scope,
    [["inApp", "==", true], ["status", "==", "ativo"], ...(query.clientId ? [["clientId", "==", query.clientId] as ["clientId", "==", string]] : [["sentMonth", "in", months] as ["sentMonth", "in", string[]]]), ...outside(home.hidden)],
    ["clientId", "app", "fromClient", "completedAt"],
  );
  const live = stillOpenFor(home.clients, query.clientId);
  const inView = (f: (typeof found)[number], view: DocView) => inDocView(f, view, home.today) && (view === "recebidos" || view === "enviados" || live(f.clientId));
  const at = (f: (typeof found)[number]) => (f.fromClient ? f.completedAt : f.app?.at) ?? "";
  const shown = found
    .filter((f) => inView(f, query.view))
    // A guia que vence antes vem primeiro; nas outras visões, o mais novo.
    .sort((a, b) => (query.view === "a-pagar" ? (a.app?.dueDate ?? "").localeCompare(b.app?.dueDate ?? "") : at(b).localeCompare(at(a))) || a.id.localeCompare(b.id));
  const page = Math.min(Math.max(1, Math.trunc(query.page)), Math.max(1, Math.ceil(shown.length / DOCS_PAGE_SIZE)));
  const files = await getManyOwn<DriveFile>(
    COLLECTIONS.partnerFiles,
    scope,
    shown.slice((page - 1) * DOCS_PAGE_SIZE, page * DOCS_PAGE_SIZE).map((f) => f.id),
  );
  return {
    rows: docRows(home, files, query.tell),
    total: shown.length,
    page,
    counts: Object.fromEntries(DOC_VIEWS.map((v) => [v, found.filter((f) => inView(f, v)).length])) as Record<DocView, number>,
  };
}

function docRows(home: AppHome, files: readonly DriveFile[], tell: boolean): AppDocRow[] {
  const access = new Map(home.clients.map((c) => [c.id, c.access]));
  const records = new Map(home.records.map((c) => [c.id, c]));
  return driveRows(files, home).map((row, i) => {
    const f = files[i];
    const reads = access.get(f.clientId ?? "") ?? "sem";
    const waiting = tell && !f.fromClient && !f.app?.seenAt && reads !== "inativo";
    if (!waiting || !home.app || !home.base) return { ...row, access: reads };
    const to = contactFor(home, f, records.get(f.clientId ?? ""));
    const url = `${home.base}${appPath(home.app.slug, `/documentos/${f.id}`)}`;
    return { ...row, access: reads, tell: whatsappMessageHref(to.phone, documentMessage({ appName: home.app.name, personName: to.name, url, today: home.today }, f)) };
  });
}
