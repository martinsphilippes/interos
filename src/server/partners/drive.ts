import "server-only";
/**
 * Portal do Contador — DriveInter (seção 8.4): envio, organização e exclusão dos arquivos do escritório. O escritório vem
 * sempre da sessão do parceiro (quem chama confere a permissão) ou da limpeza diária.
 *
 * Concorrência: o documento do espaço do escritório (`partner_drives`) é a trava de tudo o que muda espaço, pastas ou
 * nomes. Nenhum pedido simultâneo fura o limite, repete nome na mesma pasta ou usa pasta recém-excluída. A rede (gravar
 * e ler conteúdo) fica sempre fora da transação.
 *
 * Privacidade: o evento de auditoria leva autor e quantidades, nunca nome de arquivo ou cliente. O histórico de cada
 * arquivo fica nele mesmo, para o escritório.
 */
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { COLLECTIONS } from "@/domain/types";
import { SHA256_TAG, STORED_FILE_PENDING_TTL_MS, chunkBytesAt, chunkCountFor, safeFileName, sha256Tag } from "@/domain/stored-files";
import { addDays, monthOf } from "@/domain/partners/bank-calendar";
import type { OfficeClient } from "@/domain/partners/office-clients";
import type { OfficeTask } from "@/domain/partners/office-tasks";
import {
  DRIVE_MAX_SELECTION,
  DRIVE_TRIAL_TOTAL_BYTES,
  MAX_DRIVE_FOLDERS,
  changeFile,
  checkFolderName,
  driveFileProblem,
  driveMimeType,
  driveQuota,
  freeName,
  hiddenFolders,
  isDepartment,
  isDriveCompetence,
  quotaProblem,
  renamed,
  samePlace,
  searchTerms,
  withLog,
  type DriveFile,
  type DriveFolder,
  type DrivePlace,
  type DriveStorage,
  type FileChange,
  type OfficeDrive,
} from "@/domain/partners/office-drive";
import type { PartnerOffice } from "@/domain/partners/types";
import { dateKey } from "@/lib/format";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, col, getById, getManyByIds, newId, orgQuery, remove, stripUndefined, sumField, txGetOwn, txList, type WhereClause } from "../db";
import { docdb, type Query, type Transaction } from "../docdb";
import { emitEvent } from "../events";
import { driveStorage, partDoc, partRef, putObjectPart, readPart, removeContent, removeObjectPart } from "./drive-content";
import type { PartnerActor } from "./service";

/** O que a pessoa alcança: as pastas reservadas são só do responsável. Fora do alcance = "não encontrado". */
export interface DriveAccess {
  restricted: boolean;
}

/** Partes maiores no armazenamento (menos idas e vindas); 4 MB ainda cabem no limite de 4,5 MB por pedido da Vercel. */
const PART_BYTES: Record<DriveStorage, number> = { objetos: 4 * 1024 * 1024, banco: 2 * 1024 * 1024 };
export const DRIVE_MAX_PART_BYTES = PART_BYTES.objetos;
const MAX_OPEN_UPLOADS = 20;
const LOCK_TIMEOUT_MS = 10_000;
const NOT_FOUND = "Arquivo não encontrado. Recarregue a página.";

const fileRef = (id: string) => col(COLLECTIONS.partnerFiles).doc(id);
const driveRef = (officeId: string) => col(COLLECTIONS.partnerDrives).doc(officeId);
const entityOf = <T>(snap: { id: string; data(): unknown }): T => ({ ...(snap.data() as object), id: snap.id }) as T;
const findFiles = async (query: Query): Promise<DriveFile[]> => (await query.get()).docs.map((d) => entityOf<DriveFile>(d));

export const emptyDrive = (officeId: string): OfficeDrive => ({ id: officeId, organizationId: ORG_ID, officeId, folders: [], usedBytes: 0, files: 0, createdAt: "", updatedAt: "" });

/** Trava o espaço do escritório (existindo ou não). */
export async function lockDrive(tx: Transaction, officeId: string): Promise<OfficeDrive> {
  await tx.lockTimeout(LOCK_TIMEOUT_MS);
  const snap = await txGetOwn(tx, driveRef(officeId));
  return snap ? entityOf<OfficeDrive>(snap) : emptyDrive(officeId);
}

function writeDrive(tx: Transaction, drive: OfficeDrive, change: { bytes?: number; files?: number; folders?: DriveFolder[] }, at: string) {
  const { id, ...data } = drive;
  tx.set(driveRef(id), stripUndefined({ ...data, createdAt: data.createdAt || at, updatedAt: at, usedBytes: Math.max(0, drive.usedBytes + (change.bytes ?? 0)), files: Math.max(0, drive.files + (change.files ?? 0)), folders: change.folders ?? drive.folders }));
}

export const writeFile = (tx: Transaction, { id, ...data }: DriveFile, at: string) => tx.set(fileRef(id), stripUndefined({ ...data, updatedAt: at }));

async function lockFile(tx: Transaction, officeId: string, id: string): Promise<DriveFile | null> {
  const snap = await txGetOwn(tx, fileRef(id));
  return snap && snap.get("officeId") === officeId ? entityOf<DriveFile>(snap) : null;
}

/** Arquivos do escritório travados, na ordem pedida; o que não existe ou está fora do alcance vira null. */
export async function lockFiles(tx: Transaction, drive: OfficeDrive, ids: readonly string[], access: DriveAccess): Promise<(DriveFile | null)[]> {
  const hidden = new Set(hiddenFolders(drive.folders, access.restricted));
  return (await tx.getAll(...ids.map(fileRef))).map((snap) => {
    const own = snap.exists && snap.get("organizationId") === ORG_ID && snap.get("officeId") === drive.officeId;
    return own && !hidden.has(String(snap.get("folder"))) ? entityOf<DriveFile>(snap) : null;
  });
}

export function assertFolder(drive: Pick<OfficeDrive, "folders">, folder: string, access: DriveAccess) {
  const own = drive.folders.find((f) => f.id === folder);
  if (!isDepartment(folder) && (!own || (own.restricted && !access.restricted))) throw new BusinessError("Pasta não encontrada. Recarregue a página.");
}

async function ownClient(officeId: string, id: string): Promise<OfficeClient> {
  const client = await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, id);
  if (!client || client.officeId !== officeId) throw new BusinessError("Cliente não encontrado.");
  return client;
}

export function assertSelection(ids: readonly string[]): string[] {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new BusinessError("Escolha ao menos um arquivo.");
  if (unique.length > DRIVE_MAX_SELECTION) throw new BusinessError(`Escolha no máximo ${DRIVE_MAX_SELECTION} arquivos por vez.`);
  return unique;
}

export async function auditDrive(officeId: string, actor: PartnerActor, title: string, payload: Record<string, unknown>) {
  await emitEvent({ type: "partner.documents_changed", actor: { id: actor.id, name: actor.name }, entity: { type: "partner_office", id: officeId }, title, payload: { officeId, actorKind: actor.kind, ...payload } });
}

// ---------------------------------------------------------------------------
// Nomes na mesma pasta
// ---------------------------------------------------------------------------

const placeKey = (p: DrivePlace) => [p.clientId ?? "", p.folder, p.competence ?? ""].join("|");

/**
 * Nomes em uso nos lugares destes arquivos (sem contar os próprios). Uma consulta por pasta e mês. `inApp`: só os que o
 * cliente vê; para ele, um "(2)" no nome contaria que o escritório guarda ali um arquivo igual.
 */
async function namesAround(tx: Transaction, officeId: string, files: readonly (DrivePlace & { id?: string })[], inApp = false): Promise<Map<string, Set<string>>> {
  const taken = new Map(files.map((f) => [placeKey(f), new Set<string>()]));
  const moving = new Set(files.map((f) => f.id));
  const groups = new Map<string, DrivePlace[]>();
  for (const f of files) {
    const key = `${f.folder}|${f.competence ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  for (const places of groups.values()) {
    const { folder, competence, clientId } = places[0];
    const where: WhereClause[] = [["officeId", "==", officeId], ["folder", "==", folder], ["competence", "==", competence]];
    if (places.every((p) => p.clientId === clientId)) where.push(["clientId", "==", clientId]);
    if (inApp) where.push(["inApp", "==", true]);
    const found = await tx.getUnlocked(orgQuery(COLLECTIONS.partnerFiles, where).select("name", "status", "clientId"));
    for (const d of found.docs) {
      if (moving.has(d.id) || !["ativo", "enviando"].includes(String(d.get("status")))) continue;
      taken.get(placeKey({ clientId: (d.get("clientId") as string | null) ?? null, folder, competence }))?.add(String(d.get("name")).toLowerCase());
    }
  }
  return taken;
}

/** Põe cada arquivo com um nome livre no lugar dele. */
function withFreeNames(files: readonly DriveFile[], taken: Map<string, Set<string>>): DriveFile[] {
  return files.map((f) => {
    const names = taken.get(placeKey(f))!;
    const name = freeName(f.name, names);
    names.add(name.toLowerCase());
    return name === f.name ? f : { ...f, name, terms: searchTerms(name, f.competence) };
  });
}

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

export interface NewFileInput extends DrivePlace {
  name: string;
  size: number;
  /** "sha256:<hex>" do conteúdo inteiro, calculado pelo navegador e conferido na conclusão. */
  sha256: string;
  taskId?: string;
}

export interface StartedUpload {
  id: string;
  chunkSize: number;
  /** 0 = o mesmo arquivo já está guardado neste lugar: não há nada a enviar. */
  chunkCount: number;
}

/** Sem armazenamento próprio, o banco é de todos os escritórios: um limite só para a soma deles. */
async function assertTrialRoom(size: number) {
  if ((await sumField(COLLECTIONS.partnerDrives, "usedBytes")) + size > DRIVE_TRIAL_TOTAL_BYTES) throw new BusinessError("O espaço de teste do DriveInter acabou. Fale com a Intercert.");
}

/** Envio do cliente pelo app: nasce visível para ele, ligado ao pedido que responde. */
export interface ClientUpload {
  askId?: string;
  /** Arquivos que a pessoa pode mandar por dia. */
  perDay: number;
}

/** Abre o envio: reserva o espaço e o nome. `fromClient`: quem manda é o cliente, pelo app (decidido no servidor). */
export async function startUpload(officeId: string, input: NewFileInput, actor: PartnerActor, access: DriveAccess, now: Date = new Date(), fromClient?: ClientUpload): Promise<StartedUpload> {
  const name = safeFileName(input.name, "");
  const problem = driveFileProblem({ name, size: input.size });
  if (problem) throw new BusinessError(problem);
  if (!Number.isInteger(input.size) || !SHA256_TAG.test(input.sha256)) throw new BusinessError("O navegador não conseguiu ler o arquivo. Tente de novo.");
  if (input.competence !== null && !isDriveCompetence(input.competence)) throw new BusinessError("Mês inválido.");
  const storage = driveStorage();
  const [office, , task] = await Promise.all([
    getById<PartnerOffice>(COLLECTIONS.partnerOffices, officeId),
    input.clientId ? ownClient(officeId, input.clientId) : null,
    input.taskId ? getById<OfficeTask>(COLLECTIONS.partnerTasks, input.taskId) : null,
    storage === "banco" ? assertTrialRoom(input.size) : null,
  ]);
  if (!office) throw new BusinessError("Escritório parceiro não encontrado.");
  if (input.taskId && task?.officeId !== officeId) throw new BusinessError("Tarefa não encontrada.");
  const abandoned = await findFiles(abandonedQuery([["officeId", "==", officeId]], now));
  if (abandoned.length)
    await discard(
      officeId,
      abandoned.map((f) => f.id),
      "enviando",
    );
  const at = now.toISOString();
  return docdb.runTransaction(async (tx) => {
    const drive = await lockDrive(tx, officeId);
    assertFolder(drive, input.folder, access);
    const place: DrivePlace = { clientId: input.clientId, folder: input.folder, competence: input.competence };
    // Para o cliente, só vale o que ele mesmo mandou: responder "já temos" sobre os demais entregaria o arquivo a quem só
    // sabe o hash, e o de outra pessoa não serviria de anexo.
    const same = (await txList<DriveFile>(tx, COLLECTIONS.partnerFiles, [["officeId", "==", officeId], ["sha256", "==", input.sha256]])).find(
      (f) => f.status === "ativo" && samePlace(f, place) && (!input.taskId || !f.taskId || f.taskId === input.taskId) && (!fromClient || (f.inApp && f.uploadedById === actor.id)),
    );
    if (same) {
      if (input.taskId && !same.taskId) tx.update(fileRef(same.id), { taskId: input.taskId, updatedAt: at });
      return { id: same.id, chunkSize: same.chunkSize, chunkCount: 0 };
    }
    const open = await txList<DriveFile>(tx, COLLECTIONS.partnerFiles, [["uploadedById", "==", actor.id], ["status", "==", "enviando"]]);
    if (open.length >= MAX_OPEN_UPLOADS) throw new BusinessError(`Você já tem ${open.length} envios em andamento. Espere terminarem para mandar mais.`);
    if (fromClient) {
      const today = dateKey(now);
      const { docs } = await tx.getUnlocked(orgQuery(COLLECTIONS.partnerFiles, [["uploadedById", "==", actor.id], ["sentMonth", "==", monthOf(today)]]).select("createdAt"));
      const sent = docs.filter((d) => dateKey(new Date(String(d.get("createdAt")))) === today).length;
      if (sent >= fromClient.perDay) throw new BusinessError(`Você já mandou ${sent} arquivos hoje. Continue amanhã ou fale com o escritório.`);
    }
    const full = quotaProblem(drive.usedBytes, input.size, driveQuota(storage, office.driveQuotaGb));
    if (full) throw new BusinessError(full);
    const chunkSize = PART_BYTES[storage];
    const chunkCount = chunkCountFor(input.size, chunkSize);
    const [file] = withFreeNames(
      [
        {
          ...place,
          id: newId(COLLECTIONS.partnerFiles),
          organizationId: ORG_ID,
          officeId,
          name,
          terms: searchTerms(name, place.competence),
          mimeType: driveMimeType(name)!,
          size: input.size,
          sha256: input.sha256,
          storage,
          chunkSize,
          chunkCount,
          parts: Array.from({ length: chunkCount }, () => ""),
          status: "enviando",
          taskId: input.taskId,
          ...(fromClient ? { fromClient: true, inApp: true, app: { at, byName: actor.name }, askId: fromClient.askId } : {}),
          uploadedById: actor.id,
          uploadedByName: actor.name,
          sentMonth: monthOf(dateKey(now)),
          log: [],
          createdAt: at,
          updatedAt: at,
          createdBy: actor.id,
        },
      ],
      await namesAround(tx, officeId, [place], Boolean(fromClient)),
    );
    writeFile(tx, file, at);
    writeDrive(tx, drive, { bytes: file.size, files: 1 }, at);
    return { id: file.id, chunkSize, chunkCount };
  });
}

/** Envio aberto por esta pessoa; quem não abriu não o enxerga. */
async function openUpload(officeId: string, id: string, actor: PartnerActor): Promise<DriveFile> {
  const file = await getById<DriveFile>(COLLECTIONS.partnerFiles, id);
  if (!file || file.officeId !== officeId || file.uploadedById !== actor.id) throw new BusinessError(NOT_FOUND);
  return file;
}
const UPLOAD_CLOSED = "Este envio já foi encerrado. Mande o arquivo de novo.";

/** Guarda uma parte. Reenviar a mesma parte (a resposta se perdeu na rede) não grava de novo. */
export async function putPart(officeId: string, id: string, index: number, bytes: Uint8Array, actor: PartnerActor): Promise<void> {
  const file = await openUpload(officeId, id, actor);
  if (file.status !== "enviando") throw new BusinessError(UPLOAD_CLOSED);
  const expected = chunkBytesAt(file.size, index, file.chunkSize);
  if (!expected) throw new BusinessError("Parte do arquivo inválida.");
  if (bytes.byteLength !== expected) throw new BusinessError(`A parte ${index + 1} de ${file.chunkCount} chegou incompleta. Tente de novo.`);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (file.parts[index] === sha) return;
  if (file.storage === "objetos") await putObjectPart(file, index, sha, bytes);
  const kept = await docdb.runTransaction(async (tx) => {
    const current = await lockFile(tx, officeId, id);
    if (current?.status !== "enviando") return false;
    if (file.storage === "banco") tx.set(partRef(id, index), partDoc(id, bytes));
    tx.update(fileRef(id), { parts: current.parts.map((p, i) => (i === index ? sha : p)), updatedAt: new Date().toISOString() });
    return true;
  });
  if (kept) return;
  if (file.storage === "objetos") await removeObjectPart(file, index, sha).catch(() => undefined);
  throw new BusinessError(UPLOAD_CLOSED);
}

export interface FinishedUpload {
  id: string;
  name: string;
  /** Já estava guardado neste lugar antes deste envio. */
  repeated: boolean;
  /** O que já estava também já aparece no app do cliente. */
  inApp?: boolean;
}

/** Conclui o envio: lê de volta o que foi guardado e só publica se for exatamente o arquivo de quem enviou. */
export async function completeUpload(officeId: string, id: string, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<FinishedUpload> {
  const found = await getById<DriveFile>(COLLECTIONS.partnerFiles, id);
  if (found?.officeId === officeId && found.status === "ativo") {
    const drive = await getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId);
    if (!hiddenFolders(drive?.folders ?? [], access.restricted).includes(found.folder)) return { id, name: found.name, repeated: true, inApp: found.inApp };
  }
  const file = await openUpload(officeId, id, actor);
  if (file.status !== "enviando") throw new BusinessError(UPLOAD_CLOSED);
  const missing = file.parts.findIndex((p) => !p);
  if (missing >= 0) throw new BusinessError(`Falta a parte ${missing + 1} de ${file.chunkCount} do arquivo. Envie de novo.`);
  const hash = createHash("sha256");
  let crc = 0;
  for (let index = 0; index < file.chunkCount; index++) {
    const part = await readPart(file, index);
    hash.update(part);
    crc = crc32(part, crc);
  }
  if (sha256Tag(hash.digest("hex")) !== file.sha256) {
    await discard(officeId, [id], "enviando");
    throw new BusinessError("O arquivo chegou diferente do original. Envie de novo.");
  }
  const at = now.toISOString();
  return docdb.runTransaction(async (tx) => {
    const current = await lockFile(tx, officeId, id);
    if (current?.status === "ativo") return { id, name: current.name, repeated: false };
    if (current?.status !== "enviando" || current.parts.join() !== file.parts.join()) throw new BusinessError(UPLOAD_CLOSED);
    writeFile(tx, { ...current, status: "ativo", completedAt: at, crc32: crc, log: withLog(current.log, { at, byName: actor.name, text: "Enviou o arquivo" }) }, at);
    return { id, name: current.name, repeated: false };
  });
}

/** Cancela o próprio envio e devolve o espaço reservado. */
export async function cancelUpload(officeId: string, id: string, actor: PartnerActor): Promise<void> {
  const file = await openUpload(officeId, id, actor);
  if (file.status === "enviando") await discard(officeId, [id], "enviando");
}

// ---------------------------------------------------------------------------
// Apagar de vez
// ---------------------------------------------------------------------------

/**
 * Tira os arquivos de circulação e devolve o espaço na mesma transação; o conteúdo sai em seguida. O que falhar fica como
 * "apagando", fora das telas, e a limpeza diária termina. `status` é o que eles ainda precisam ter: o envio pode ter
 * terminado, e o arquivo, saído da lixeira.
 */
async function discard(officeId: string, ids: readonly string[], status: "enviando" | "lixeira"): Promise<{ count: number; failed: number }> {
  const doomed = await docdb.runTransaction(async (tx) => {
    const drive = await lockDrive(tx, officeId);
    const own = (await lockFiles(tx, drive, ids, { restricted: true })).filter((f): f is DriveFile => f?.status === status);
    const at = new Date().toISOString();
    for (const f of own) tx.update(fileRef(f.id), { status: "apagando", updatedAt: at });
    if (own.length) writeDrive(tx, drive, { bytes: -own.reduce((sum, f) => sum + f.size, 0), files: -own.length }, at);
    return own;
  });
  return { count: doomed.length, failed: await wipe(doomed) };
}

/** Conteúdos apagados ao mesmo tempo. */
const WIPERS = 6;

/** Apaga o conteúdo e o registro. Devolve quantos falharam. */
async function wipe(files: readonly DriveFile[], deadline?: number): Promise<number> {
  const queue = [...files];
  let failed = 0;
  const work = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      if (deadline && Date.now() >= deadline) return;
      try {
        await removeContent(file);
        await remove(COLLECTIONS.partnerFiles, file.id);
      } catch (error) {
        console.error(`[driveinter] o conteúdo do arquivo ${file.id} ficou para a limpeza diária`, error);
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: WIPERS }, work));
  return failed;
}

/** Por vez: a tela responde em segundos, e quem tiver mais esvazia de novo. */
const EMPTY_TRASH_MAX = 500;

/** Apaga de vez os arquivos escolhidos da lixeira ou a lixeira inteira. */
export async function purgeTrash(officeId: string, ids: readonly string[] | "tudo", actor: PartnerActor): Promise<{ purged: number; more: boolean }> {
  const found =
    ids === "tudo"
      ? await findFiles(orgQuery(COLLECTIONS.partnerFiles, [["officeId", "==", officeId], ["status", "==", "lixeira"]]).limit(EMPTY_TRASH_MAX + 1))
      : [...(await getManyByIds<DriveFile>(COLLECTIONS.partnerFiles, assertSelection(ids))).values()].filter((f) => f.officeId === officeId);
  const { count } = await discard(
    officeId,
    found.slice(0, EMPTY_TRASH_MAX).map((f) => f.id),
    "lixeira",
  );
  if (!count) throw new BusinessError(ids === "tudo" ? "A lixeira já está vazia." : "Só arquivos da lixeira podem ser apagados de vez.");
  await auditDrive(officeId, actor, `Escritório apagou ${count} arquivo(s) de vez`, { action: "apagar", count });
  return { purged: count, more: found.length > EMPTY_TRASH_MAX };
}

// ---------------------------------------------------------------------------
// Organizar
// ---------------------------------------------------------------------------

export interface FilesOutcome {
  changed: number;
  refused: { name: string; reason: string }[];
}

/** A mesma mudança em um ou vários arquivos. Um só: a recusa vira erro. Vários: muda os que podem e diz quais não. */
export async function changeFiles(officeId: string, ids: readonly string[], change: FileChange, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<FilesOutcome> {
  const unique = assertSelection(ids);
  if (change.kind === "renomear" && unique.length > 1) throw new BusinessError("Renomeie um arquivo por vez.");
  const client = change.kind === "mover" && change.clientId ? await ownClient(officeId, change.clientId) : null;
  if (change.kind === "mover" && change.competence && !isDriveCompetence(change.competence)) throw new BusinessError("Mês inválido.");
  const at = now.toISOString();
  const outcome = await docdb.runTransaction(async (tx) => {
    const drive = await lockDrive(tx, officeId);
    if (change.kind === "mover" && change.folder) assertFolder(drive, change.folder, access);
    const ctx = { at, today: dateKey(now), byName: actor.name, folders: drive.folders, clientName: () => client?.tradeName ?? "Cliente" };
    const result: FilesOutcome = { changed: 0, refused: [] };
    const next: DriveFile[] = [];
    for (const file of await lockFiles(tx, drive, unique, access)) {
      let applied = change;
      if (file && change.kind === "renomear") {
        const name = safeFileName(renamed(file.name, change.name), "");
        applied = { kind: "renomear", name };
        if (!name || !driveMimeType(name)) throw new BusinessError("Informe o nome do arquivo.");
      }
      const r = file ? changeFile(file, applied, ctx) : { error: NOT_FOUND };
      if ("error" in r) {
        if (unique.length === 1) throw new BusinessError(r.error);
        result.refused.push({ name: file?.name ?? "Arquivo", reason: r.error });
      } else if (r.file !== file) next.push(r.file);
    }
    let named = next;
    if (change.kind !== "excluir") {
      const taken = await namesAround(tx, officeId, next);
      // Quem renomeia escolheu o nome: melhor avisar que já existe do que trocar por outro.
      const clash = change.kind === "renomear" && next.find((f) => taken.get(placeKey(f))!.has(f.name.toLowerCase()));
      if (clash) throw new BusinessError(`Já existe "${clash.name}" neste lugar.`);
      named = withFreeNames(next, taken);
    }
    for (const f of named) writeFile(tx, f, at);
    result.changed = named.length;
    return result;
  });
  if (change.kind === "excluir" && outcome.changed) await auditDrive(officeId, actor, `Escritório mandou ${outcome.changed} arquivo(s) para a lixeira`, { action: "excluir", count: outcome.changed });
  return outcome;
}

/** Cria ou altera uma pasta do escritório. */
export async function saveFolder(officeId: string, input: { id?: string; name: string; restricted: boolean }, actor: PartnerActor): Promise<void> {
  await docdb.runTransaction(async (tx) => {
    const drive = await lockDrive(tx, officeId);
    if (input.id && !drive.folders.some((f) => f.id === input.id)) throw new BusinessError("Pasta não encontrada. Recarregue a página.");
    if (!input.id && drive.folders.length >= MAX_DRIVE_FOLDERS) throw new BusinessError(`O escritório pode ter até ${MAX_DRIVE_FOLDERS} pastas próprias.`);
    const checked = checkFolderName(input.name, drive.folders, input.id);
    if ("error" in checked) throw new BusinessError(checked.error);
    const folder: DriveFolder = { id: input.id ?? newId(COLLECTIONS.partnerDrives), name: checked.name, restricted: input.restricted || undefined };
    writeDrive(tx, drive, { folders: input.id ? drive.folders.map((f) => (f.id === input.id ? folder : f)) : [...drive.folders, folder] }, new Date().toISOString());
  });
  await auditDrive(officeId, actor, input.id ? "Escritório alterou uma pasta" : "Escritório criou uma pasta", { action: input.id ? "pasta_editar" : "pasta_criar" });
}

/**
 * Exclui uma pasta vazia. Arquivo dela que esteja na lixeira volta em "Geral", se for restaurado; o de pasta reservada
 * segura a exclusão: sem a pasta, a equipe passaria a vê-lo.
 */
export async function removeFolder(officeId: string, id: string, actor: PartnerActor): Promise<void> {
  await docdb.runTransaction(async (tx) => {
    const drive = await lockDrive(tx, officeId);
    const folder = drive.folders.find((f) => f.id === id);
    if (!folder) throw new BusinessError("Pasta não encontrada. Recarregue a página.");
    const inside = await tx.getUnlocked(orgQuery(COLLECTIONS.partnerFiles, [["officeId", "==", officeId], ["folder", "==", id]]).select("status"));
    const statuses = inside.docs.map((d) => String(d.get("status")));
    const count = statuses.filter((s) => s === "ativo" || s === "enviando").length;
    if (count) throw new BusinessError(`A pasta tem ${count} arquivo(s). Mova ou exclua antes.`);
    const asked = await Promise.all(
      [orgQuery(COLLECTIONS.partnerAppAsks, [["officeId", "==", officeId], ["folder", "==", id], ["status", "==", "aberto"]]), orgQuery(COLLECTIONS.partnerAppAskRules, [["officeId", "==", officeId], ["folder", "==", id]])].map((q) => tx.getUnlocked(q.select("folder").limit(1))),
    );
    if (asked.some((r) => r.size)) throw new BusinessError("O AppInter pede documentos aos clientes para esta pasta. Mude ou exclua esses pedidos antes.");
    const trashed = folder.restricted ? statuses.filter((s) => s === "lixeira").length : 0;
    if (trashed) throw new BusinessError(`A pasta reservada ainda tem ${trashed} arquivo(s) na lixeira. Apague de vez ou restaure antes.`);
    writeDrive(tx, drive, { folders: drive.folders.filter((f) => f.id !== id) }, new Date().toISOString());
  });
  await auditDrive(officeId, actor, "Escritório excluiu uma pasta", { action: "pasta_excluir" });
}

// ---------------------------------------------------------------------------
// Limpeza diária
// ---------------------------------------------------------------------------

const CLEANUP_BATCH = 200;
/** O link vencido fica este tempo na tela, para o escritório saber que existiu. */
const SHARE_KEEP_DAYS = 90;

/** Envios largados no meio (a pessoa fechou a tela). */
const abandonedQuery = (where: WhereClause[], now: Date): Query =>
  orgQuery(COLLECTIONS.partnerFiles, [...where, ["status", "==", "enviando"]])
    .where("createdAt", "<=", new Date(now.getTime() - STORED_FILE_PENDING_TTL_MS).toISOString())
    .limit(CLEANUP_BATCH);

export interface DriveSweepResult {
  abandoned: number;
  purged: number;
  shares: number;
  failed: number;
  /** O tempo acabou antes de terminar. */
  pending: boolean;
}

/** Descarta envios largados, esvazia o que venceu na lixeira, termina o que ficou pela metade e tira links antigos. */
export async function sweepDrives(now: Date = new Date(), options: { deadline?: number } = {}): Promise<DriveSweepResult> {
  const today = dateKey(now);
  const out: DriveSweepResult = { abandoned: 0, purged: 0, shares: 0, failed: 0, pending: false };
  const late = () => Boolean(options.deadline && Date.now() >= options.deadline);
  /** Em lotes, até acabar. A falha num escritório não para os outros: ele fica para amanhã. */
  const discardAll = async (query: Query, status: "enviando" | "lixeira"): Promise<number> => {
    let total = 0;
    while (!late()) {
      const byOffice = new Map<string, string[]>();
      for (const f of await findFiles(query)) byOffice.set(f.officeId, [...(byOffice.get(f.officeId) ?? []), f.id]);
      let count = 0;
      for (const [officeId, ids] of byOffice) {
        try {
          const done = await discard(officeId, ids, status);
          count += done.count;
          out.failed += done.failed;
        } catch (error) {
          console.error(`[driveinter] a limpeza do escritório ${officeId} ficou para amanhã`, error);
          out.failed++;
        }
      }
      total += count;
      if (!count) break;
    }
    return total;
  };
  // Primeiro o que falhou ontem: é tentado uma vez, e o que falhar hoje fica para amanhã.
  out.failed += await wipe(await findFiles(orgQuery(COLLECTIONS.partnerFiles, [["status", "==", "apagando"]]).limit(CLEANUP_BATCH * 5)), options.deadline);
  out.abandoned = await discardAll(abandonedQuery([], now), "enviando");
  out.purged = await discardAll(orgQuery(COLLECTIONS.partnerFiles, [["status", "==", "lixeira"]]).where("purgeOn", "<=", today).limit(CLEANUP_BATCH), "lixeira");
  const shares = await orgQuery(COLLECTIONS.partnerShares).where("expiresOn", "<=", addDays(today, -SHARE_KEEP_DAYS)).get();
  const batch = docdb.batch();
  for (const d of shares.docs) batch.delete(d.ref);
  await batch.commit();
  out.shares = shares.size;
  out.pending = late();
  return out;
}

/** Espaço do escritório para a administração da Intercert: só quantidades. */
export async function driveUsage(office: Pick<PartnerOffice, "id" | "driveQuotaGb">): Promise<{ usedBytes: number; files: number; quota: number; storage: DriveStorage }> {
  const drive = await getById<OfficeDrive>(COLLECTIONS.partnerDrives, office.id);
  const storage = driveStorage();
  return { usedBytes: drive?.usedBytes ?? 0, files: drive?.files ?? 0, quota: driveQuota(storage, office.driveQuotaGb), storage };
}
