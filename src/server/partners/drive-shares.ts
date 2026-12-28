import "server-only";
/**
 * Portal do Contador — DriveInter: links para o cliente do escritório baixar arquivos (seção 8.4). Quem tem o endereço
 * abre sem login, só esses arquivos, até a data e enquanto o escritório tiver o módulo. O token aparece uma vez, ao
 * criar; o banco guarda o hash dele.
 */
import { COLLECTIONS } from "@/domain/types";
import { addDays } from "@/domain/partners/bank-calendar";
import { DRIVE_ZIP_MAX_BYTES, SHARE_ALL_FILES, SHARE_DAYS, hiddenFolders, opensInBrowser, shareState, type DriveFile, type DriveShare, type OfficeDrive } from "@/domain/partners/office-drive";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import type { PartnerOffice } from "@/domain/partners/types";
import { dateKey } from "@/lib/format";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, col, getById, getManyByIds, stripUndefined, txGetOwn } from "../db";
import { FieldValue, docdb } from "../docdb";
import { generatePortalToken, hashPortalToken, portalLinkIdFor } from "../portal/token";
import { assertSelection, auditDrive, type DriveAccess } from "./drive";
import { fileResponse, zipResponse } from "./drive-content";
import type { PartnerActor } from "./service";

const shareRef = (id: string) => col(COLLECTIONS.partnerShares).doc(id);

export interface CreatedShare {
  /** Só existe aqui: não dá para recuperar depois. */
  token: string;
  expiresOn: string;
  names: string[];
  /** Cliente, quando todos os arquivos são do mesmo. */
  clientId?: string;
}

export async function createShare(officeId: string, input: { fileIds: readonly string[]; days: number }, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<CreatedShare> {
  const ids = assertSelection(input.fileIds);
  if (!(SHARE_DAYS as readonly number[]).includes(input.days)) throw new BusinessError("Escolha até quando o link vale.");
  const [drive, found] = await Promise.all([getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId), getManyByIds<DriveFile>(COLLECTIONS.partnerFiles, ids)]);
  const folders = drive?.folders ?? [];
  const hidden = hiddenFolders(folders, access.restricted);
  const files = ids.map((id) => found.get(id)).filter((f): f is DriveFile => f?.officeId === officeId && f.status === "ativo" && !hidden.includes(f.folder));
  if (files.length !== ids.length) throw new BusinessError("Um dos arquivos não está mais disponível. Recarregue a página.");
  const at = now.toISOString();
  const token = generatePortalToken();
  const clientIds = new Set(files.map((f) => f.clientId));
  const names = files.map((f) => f.name);
  const share: Omit<DriveShare, "id"> = {
    organizationId: ORG_ID,
    officeId,
    title: names.length === 1 ? names[0] : `${names[0]} e mais ${names.length - 1}`,
    clientId: clientIds.size === 1 ? (files[0].clientId ?? undefined) : undefined,
    fileIds: ids,
    restricted: files.some((f) => folders.some((own) => own.id === f.folder && own.restricted)) || undefined,
    expiresOn: addDays(dateKey(now), input.days),
    opens: 0,
    createdBy: actor.id,
    createdByName: actor.name,
    createdAt: at,
    updatedAt: at,
  };
  await shareRef(hashPortalToken(token)).set(stripUndefined(share));
  await auditDrive(officeId, actor, `Escritório criou um link com ${ids.length} arquivo(s)`, { action: "compartilhar", count: ids.length, days: input.days });
  return { token, expiresOn: share.expiresOn, names, clientId: share.clientId };
}

export async function revokeShare(officeId: string, id: string, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  const changed = await docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, shareRef(id));
    if (!snap || snap.get("officeId") !== officeId || (snap.get("restricted") && !access.restricted)) throw new BusinessError("Link não encontrado.");
    if (snap.get("revokedAt")) return false;
    tx.update(shareRef(id), { revokedAt: at, revokedByName: actor.name, updatedAt: at });
    return true;
  });
  if (changed) await auditDrive(officeId, actor, "Escritório cancelou um link", { action: "cancelar_link" });
}

export interface SharedFiles {
  id: string;
  officeName: string;
  expiresOn: string;
  files: DriveFile[];
}

/** O que o endereço mostra. Inexistente, vencido, cancelado ou sem arquivo: null, sem dizer qual. */
export async function sharedFiles(token: string, now: Date = new Date()): Promise<SharedFiles | null> {
  const id = portalLinkIdFor(token);
  const share = id ? await getById<DriveShare>(COLLECTIONS.partnerShares, id) : null;
  if (!share || shareState(share, dateKey(now)) !== "ativo") return null;
  const [office, found] = await Promise.all([getById<PartnerOffice>(COLLECTIONS.partnerOffices, share.officeId), getManyByIds<DriveFile>(COLLECTIONS.partnerFiles, share.fileIds)]);
  if (office?.status !== "ativo" || !effectiveSubmodules(office.submodules).has("documentos")) return null;
  // O que foi para a lixeira some do link; restaurado, volta.
  const files = share.fileIds.map((f) => found.get(f)).filter((f): f is DriveFile => f?.officeId === share.officeId && f.status === "ativo");
  return files.length ? { id: share.id, officeName: office.name, expiresOn: share.expiresOn, files } : null;
}

/**
 * Um arquivo do link ou todos num .zip. null = o endereço não vale (mais). Conta a abertura que deu certo; ver a
 * página não conta: o WhatsApp abre todo endereço para montar a prévia.
 */
export async function openSharedFile(token: string, fileId: string, download: boolean, now: Date = new Date()): Promise<Response | null> {
  const shared = await sharedFiles(token, now);
  if (!shared) return null;
  const files = fileId === SHARE_ALL_FILES ? shared.files : shared.files.filter((f) => f.id === fileId);
  if (!files.length || (fileId === SHARE_ALL_FILES && files.reduce((sum, f) => sum + f.size, 0) > DRIVE_ZIP_MAX_BYTES)) return null;
  const response = await (fileId === SHARE_ALL_FILES ? zipResponse("documentos.zip", files, () => []) : fileResponse(files[0], download || !opensInBrowser(files[0].mimeType)));
  const at = now.toISOString();
  await shareRef(shared.id).update({ opens: FieldValue.increment(1), lastOpenAt: at, updatedAt: at });
  return response;
}
