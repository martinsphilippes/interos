/** Portal do Contador — DriveInter: leitura dos arquivos do escritório ativo (seção 8.4). */
import { COLLECTIONS } from "@/domain/types";
import { addMonths, monthOf } from "@/domain/partners/bank-calendar";
import type { OfficeClient } from "@/domain/partners/office-clients";
import {
  OFFICE_OWN,
  OFFICE_OWN_LABEL,
  clientMonth,
  driveQuota,
  folderLabel,
  folderOptions,
  hiddenFolders,
  searchPlan,
  shareState,
  type AppPublication,
  type ClientMonthRow,
  type DriveClient,
  type DriveFile,
  type DriveFolder,
  type DriveLogEntry,
  type DrivePlace,
  type DriveShare,
  type FolderOption,
  type OfficeDrive,
  type ShareState,
} from "@/domain/partners/office-drive";
import { competenceLabel } from "@/domain/partners/office-tasks";
import type { PartnerOffice } from "@/domain/partners/types";
import { dateKey } from "@/lib/format";
import { driveStorage } from "../partners/drive-content";
import { fieldsOwn, getManyOwn, getOwn, listOwn, type PortalScope } from "./scope";

/** Resultados das ações e do envio, para as telas do portal (que só importam desta pasta). */
export type { FilesOutcome, FinishedUpload } from "../partners/drive";

/** Pastas reservadas são do responsável; para os outros, nem aparecem. */
export const driveAccess = (scope: PortalScope) => ({ restricted: scope.role === "responsavel" });

export interface DriveClientOption extends DriveClient {
  phone?: string;
  /** Inativo: continua no filtro, para achar os arquivos antigos; não recebe novos. */
  inactive?: boolean;
}

export interface DriveUsage {
  usedBytes: number;
  files: number;
  quota: number;
}

export interface DriveHome {
  today: string;
  clients: DriveClientOption[];
  folders: FolderOption[];
  /** Como estão gravadas, para reconhecer o lugar e nomear as pastas. */
  own: DriveFolder[];
  /** Só servidor: pastas que esta pessoa não vê, para as consultas. */
  hidden: string[];
  /** Só servidor: o cadastro dos clientes, para as telas que usam mais do que nome e documento. */
  records: OfficeClient[];
  usage: DriveUsage;
}

/** O que toda visão do DriveInter usa: clientes, pastas e espaço. */
export async function getDriveHome(scope: PortalScope, office: Pick<PartnerOffice, "driveQuotaGb">): Promise<DriveHome> {
  const [clients, drive] = await Promise.all([listOwn<OfficeClient>(COLLECTIONS.partnerOfficeClients, scope), getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId)]);
  const { restricted } = driveAccess(scope);
  const hidden = hiddenFolders(drive?.folders ?? [], restricted);
  const own = (drive?.folders ?? []).filter((f) => !hidden.includes(f.id));
  return {
    today: dateKey(new Date()),
    clients: clients
      .map((c) => ({ id: c.id, name: c.tradeName, legalName: c.legalName, document: c.document, externalCode: c.externalCode, phone: c.phone, inactive: c.status !== "ativo" || undefined }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    folders: folderOptions(own, restricted),
    own,
    hidden,
    records: clients,
    usage: { usedBytes: drive?.usedBytes ?? 0, files: drive?.files ?? 0, quota: driveQuota(driveStorage(), office.driveQuotaGb) },
  };
}

type Where = NonNullable<Parameters<typeof listOwn>[2]>;

/** Tira da consulta as pastas que a pessoa não vê. */
export const outside = (hidden: readonly string[]): Where => hidden.map((id) => ["folder", "!=", id]);

/** Pastas que esta pessoa não vê, para as leituras fora da tela do DriveInter. */
async function hiddenOf(scope: PortalScope): Promise<string[]> {
  const drive = await getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId);
  return hiddenFolders(drive?.folders ?? [], driveAccess(scope).restricted);
}

export interface DriveRow extends DrivePlace {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  clientName: string;
  /** Cliente · pasta · mês. */
  place: string;
  sentAt: string;
  sentBy: string;
  /** Está no app do cliente: desde quando, os dados da guia e o que o cliente fez com ela. */
  app?: AppPublication;
  /** O próprio cliente mandou, pelo app. */
  fromClient?: true;
  log: DriveLogEntry[];
  trashedByName?: string;
  /** Dia em que sai da lixeira para sempre. */
  purgeOn?: string;
}

export function driveRows(files: readonly DriveFile[], home: Pick<DriveHome, "clients" | "own">): DriveRow[] {
  const names = new Map(home.clients.map((c) => [c.id, c.name]));
  return files.map((f) => {
    const clientName = f.clientId ? (names.get(f.clientId) ?? "Cliente") : OFFICE_OWN_LABEL;
    return {
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      size: f.size,
      clientId: f.clientId,
      folder: f.folder,
      competence: f.competence,
      clientName,
      place: [clientName, folderLabel(f.folder, home.own), competenceLabel(f.competence ?? undefined)].filter(Boolean).join(" · "),
      sentAt: f.completedAt ?? f.createdAt,
      sentBy: f.uploadedByName,
      app: f.inApp ? f.app : undefined,
      fromClient: f.fromClient,
      log: f.log,
      trashedByName: f.trashedByName,
      purgeOn: f.purgeOn,
    };
  });
}

export const DRIVE_PAGE_SIZE = 50;
/** Acima disto a lista avisa para filtrar: ninguém acha um arquivo na página 20. */
const MAX_LISTED = 1000;
/** Sem cliente, mês nem busca, só os envios dos últimos meses: a lista não relê o acervo inteiro a cada visita. */
export const RECENT_MONTHS = 3;

export interface DriveQuery {
  /** `OFFICE_OWN` = os do próprio escritório. */
  clientId?: string;
  folder?: string;
  competence?: string;
  q?: string;
  page: number;
}

export interface DrivePage {
  rows: DriveRow[];
  total: number;
  page: number;
  /** Mostra só os últimos meses. */
  recent: boolean;
  /** Há mais do que a lista mostra. */
  capped: boolean;
}

/** Une as consultas (sem repetir), ordena do mais novo para o mais antigo e busca por inteiro só a página pedida. */
async function pageOf(scope: PortalScope, home: DriveHome, queries: Where[], by: "completedAt" | "trashedAt", page: number): Promise<Omit<DrivePage, "recent">> {
  const found = await Promise.all(queries.map((where) => fieldsOwn<DriveFile, "completedAt" | "trashedAt">(COLLECTIONS.partnerFiles, scope, where, [by], { by, limit: MAX_LISTED + 1 })));
  const at = new Map(found.flat().map((f) => [f.id, f[by] ?? ""]));
  const ids = [...at.keys()].sort((a, b) => at.get(b)!.localeCompare(at.get(a)!) || a.localeCompare(b)).slice(0, MAX_LISTED);
  const current = Math.min(Math.max(1, Math.trunc(page)), Math.max(1, Math.ceil(ids.length / DRIVE_PAGE_SIZE)));
  const files = await getManyOwn<DriveFile>(COLLECTIONS.partnerFiles, scope, ids.slice((current - 1) * DRIVE_PAGE_SIZE, current * DRIVE_PAGE_SIZE));
  return { rows: driveRows(files, home), total: ids.length, page: current, capped: at.size > MAX_LISTED };
}

/** Arquivos com os filtros da tela, dos enviados por último aos primeiros. */
export async function listDriveFiles(scope: PortalScope, home: DriveHome, query: DriveQuery): Promise<DrivePage> {
  const where: Where = [["status", "==", "ativo"], ...outside(home.hidden)];
  if (query.folder) where.push(["folder", "==", query.folder]);
  if (query.clientId) where.push(["clientId", "==", query.clientId === OFFICE_OWN ? null : query.clientId]);
  if (query.competence) where.push(["competence", "==", query.competence]);
  const plan = searchPlan(query.q ?? "", query.clientId ? [] : home.clients);
  const recent = !plan.length && !query.clientId && !query.competence;
  let queries: Where[] = [where];
  if (plan.length) queries = plan.map((p) => [...where, ...(p.clientId ? [["clientId", "==", p.clientId] as Where[number]] : []), ...p.terms.map((t): Where[number] => ["terms", "array-contains", t])]);
  else if (recent) queries = Array.from({ length: RECENT_MONTHS }, (_, i) => [...where, ["sentMonth", "==", addMonths(monthOf(home.today), -i)]]);
  return { ...(await pageOf(scope, home, queries, "completedAt", query.page)), recent };
}

/** Lixeira, do excluído por último ao primeiro. */
export async function listDriveTrash(scope: PortalScope, home: DriveHome, page: number): Promise<Omit<DrivePage, "recent">> {
  return pageOf(scope, home, [[["status", "==", "lixeira"], ...outside(home.hidden)]], "trashedAt", page);
}

/** Quem já tem arquivo no mês, por pasta. Só clientes ativos: é a lista do que ainda falta chegar. */
export async function driveMonth(scope: PortalScope, home: DriveHome, month: string, folder?: string): Promise<ClientMonthRow[]> {
  const files = await fieldsOwn<DriveFile, "clientId" | "folder">(COLLECTIONS.partnerFiles, scope, [["status", "==", "ativo"], ["competence", "==", month], ...outside(home.hidden)], ["clientId", "folder"]);
  return clientMonth(
    files,
    home.clients.filter((c) => !c.inactive),
    folder,
  );
}

export interface DriveShareRow {
  id: string;
  title: string;
  clientName?: string;
  files: number;
  state: ShareState;
  expiresOn: string;
  opens: number;
  lastOpenAt?: string;
  createdAt: string;
  createdByName: string;
  revokedByName?: string;
}

const MAX_SHARES = 300;

/** Links criados pelo escritório, do mais novo ao mais antigo. */
export async function listDriveShares(scope: PortalScope, home: DriveHome): Promise<DriveShareRow[]> {
  const { restricted } = driveAccess(scope);
  const names = new Map(home.clients.map((c) => [c.id, c.name]));
  const [latest, ...reserved] = await Promise.all([
    fieldsOwn<DriveShare, "createdAt">(COLLECTIONS.partnerShares, scope, [], ["createdAt"], { by: "createdAt", limit: MAX_SHARES }),
    // O arquivo pode ter ido para a pasta reservada (ou a pasta, virado reservada) depois do link.
    ...home.hidden.map((folder) => fieldsOwn<DriveFile, "folder">(COLLECTIONS.partnerFiles, scope, [["folder", "==", folder]], ["folder"])),
  ]);
  const hidden = new Set(reserved.flat().map((f) => f.id));
  const shares = await getManyOwn<DriveShare>(
    COLLECTIONS.partnerShares,
    scope,
    latest.map((s) => s.id),
  );
  return shares
    .filter((s) => restricted || (!s.restricted && !s.fileIds.some((id) => hidden.has(id))))
    .map((s) => ({
      id: s.id,
      title: s.title,
      clientName: s.clientId ? names.get(s.clientId) : undefined,
      files: s.fileIds.length,
      state: shareState(s, home.today),
      expiresOn: s.expiresOn,
      opens: s.opens,
      lastOpenAt: s.lastOpenAt,
      createdAt: s.createdAt,
      createdByName: s.createdByName,
      revokedByName: s.revokedByName,
    }));
}

export type TaskFile = Pick<DriveRow, "id" | "name" | "mimeType" | "size" | "sentAt" | "sentBy" | "app" | "fromClient">;

/** Arquivos anexados a uma tarefa, na ordem em que chegaram. */
export async function taskFiles(scope: PortalScope, taskId: string): Promise<TaskFile[]> {
  const files = await listOwn<DriveFile>(COLLECTIONS.partnerFiles, scope, [["taskId", "==", taskId], ["status", "==", "ativo"], ...outside(await hiddenOf(scope))]);
  return files.sort((a, b) => (a.completedAt ?? "").localeCompare(b.completedAt ?? "")).map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size, sentAt: f.completedAt ?? f.createdAt, sentBy: f.uploadedByName, app: f.inApp ? f.app : undefined, fromClient: f.fromClient }));
}

/** Arquivos que esta pessoa pode abrir, na ordem pedida; os outros ficam de fora ("não encontrado"). */
export async function openableFiles(scope: PortalScope, ids: readonly string[], options: { trash: boolean }): Promise<DriveFile[]> {
  const [files, hidden] = await Promise.all([getManyOwn<DriveFile>(COLLECTIONS.partnerFiles, scope, ids), hiddenOf(scope)]);
  return files.filter((f) => (f.status === "ativo" || (options.trash && f.status === "lixeira")) && !hidden.includes(f.folder));
}

/** Nome do cliente e rótulo da pasta de cada arquivo, para as pastas dentro do .zip. */
export async function placeNames(scope: PortalScope, files: readonly DriveFile[]): Promise<(file: DriveFile) => string[]> {
  const clientIds = [...new Set(files.map((f) => f.clientId).filter((id): id is string => Boolean(id)))];
  const [clients, drive] = await Promise.all([getManyOwn<OfficeClient>(COLLECTIONS.partnerOfficeClients, scope, clientIds), getOwn<OfficeDrive>(COLLECTIONS.partnerDrives, scope, scope.officeId)]);
  const names = new Map(clients.map((c) => [c.id, c.tradeName]));
  return (f) => [f.clientId ? (names.get(f.clientId) ?? "Cliente") : OFFICE_OWN_LABEL, folderLabel(f.folder, drive?.folders ?? [])];
}
