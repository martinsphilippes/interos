import "server-only";
/**
 * Portal do Contador — AppInter (seção 8.5): os arquivos do DriveInter no app do cliente. Nada aparece lá sozinho: alguém
 * do escritório publica, e é isso que avisa o cliente.
 */
import { COLLECTIONS } from "@/domain/types";
import { INACTIVE_CLIENT } from "@/domain/partners/client-app-office";
import { changeFile, type DriveFile, type PaymentInfo } from "@/domain/partners/office-drive";
import { dateKey } from "@/lib/format";
import { BusinessError } from "../auth/error-classes";
import { orgQuery } from "../db";
import { docdb, type Transaction } from "../docdb";
import { assertSelection, lockDrive, lockFiles, writeFile, type DriveAccess, type FilesOutcome } from "./drive";
import type { PartnerActor } from "./service";

export interface PublishItem extends PaymentInfo {
  id: string;
}
export interface Published extends FilesOutcome {
  /** Os que entraram no app agora: são eles que geram aviso (corrigir o vencimento não avisa de novo). */
  fresh: DriveFile[];
}

/** O app não abre para o cliente inativado: o que fosse para lá ninguém leria. */
export async function inactiveClients(tx: Transaction, officeId: string): Promise<Set<string>> {
  const { docs } = await tx.getUnlocked(orgQuery(COLLECTIONS.partnerOfficeClients, [["officeId", "==", officeId], ["status", "==", "inativo"]]).select("status"));
  return new Set(docs.map((d) => d.id));
}

/** Põe os arquivos no app, cada guia com o vencimento dela, ou corrige os que já estão lá. */
export async function publishFiles(officeId: string, items: readonly PublishItem[], actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<Published> {
  const infos = new Map(items.map(({ id, ...info }) => [id, info]));
  const ids = assertSelection([...infos.keys()]);
  const at = now.toISOString();
  return docdb.runTransaction(async (tx) => {
    const drive = await lockDrive(tx, officeId);
    const inactive = await inactiveClients(tx, officeId);
    const ctx = { at, today: dateKey(now), byName: actor.name, folders: drive.folders, clientName: () => "Cliente" };
    const publish = (file: DriveFile) => (file.clientId && inactive.has(file.clientId) ? { error: INACTIVE_CLIENT } : changeFile(file, { kind: "publicar", ...infos.get(file.id) }, ctx));
    const out: Published = { changed: 0, refused: [], fresh: [] };
    const next: DriveFile[] = [];
    for (const file of await lockFiles(tx, drive, ids, access)) {
      const r = file ? publish(file) : { error: "Arquivo não encontrado. Recarregue a página." };
      if ("error" in r) {
        if (ids.length === 1) throw new BusinessError(r.error);
        out.refused.push({ name: file?.name ?? "Arquivo", reason: r.error });
      } else if (r.file !== file) {
        next.push(r.file);
        if (!file!.inApp) out.fresh.push(r.file);
      }
    }
    for (const f of next) writeFile(tx, f, at);
    out.changed = next.length;
    return out;
  });
}

const GONE = "Este documento não está mais no app.";

/** Muda o que o cliente fez com o arquivo (abriu, pagou). Quem chama já conferiu que a pessoa o vê. */
async function touch(officeId: string, id: string, change: (file: DriveFile) => DriveFile | null, now: Date): Promise<void> {
  await docdb.runTransaction(async (tx) => {
    const [file] = await lockFiles(tx, await lockDrive(tx, officeId), [id], { restricted: true });
    if (!file?.inApp || !file.app || file.status !== "ativo") throw new BusinessError(GONE);
    const next = change(file);
    if (next) writeFile(tx, next, now.toISOString());
  });
}

/** Primeira vez que alguém do cliente abriu: é a prova de entrega do escritório. */
export async function markSeen(file: DriveFile, person: { name: string }, now: Date = new Date()): Promise<void> {
  if (file.app?.seenAt || file.fromClient) return;
  await touch(file.officeId, file.id, (f) => (f.app!.seenAt ? null : { ...f, app: { ...f.app!, seenAt: now.toISOString(), seenByName: person.name } }), now);
}

/** O cliente diz que pagou a guia, ou desfaz. */
export async function markPaid(officeId: string, id: string, paid: boolean, person: { name: string }, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  await touch(
    officeId,
    id,
    (f) => {
      if (!f.app!.dueDate) throw new BusinessError("Este documento não tem vencimento.");
      if (Boolean(f.app!.paidAt) === paid) return null;
      return { ...f, app: { ...f.app!, seenAt: f.app!.seenAt ?? at, seenByName: f.app!.seenByName ?? person.name, paidAt: paid ? at : undefined, paidByName: paid ? person.name : undefined } };
    },
    now,
  );
}
