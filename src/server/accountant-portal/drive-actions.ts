"use server";
/**
 * Portal do Contador — ações do DriveInter (seção 8.4). O envio e o download são rotas (src/app/api/portal-contador):
 * o conteúdo não cabe numa Server Action.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { COLLECTIONS, type ActionResult } from "@/domain/types";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { DRIVE_MAX_SELECTION, shareMessage, sharePath, whatsappMessageHref, type FileChange } from "@/domain/partners/office-drive";
import { mailtoHref } from "@/components/clients/contact-links";
import { BusinessError, failAction } from "../auth/errors";
import { requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { changeFiles, purgeTrash, removeFolder, saveFolder, type FilesOutcome } from "../partners/drive";
import { createShare, revokeShare } from "../partners/drive-shares";
import type { PartnerActor } from "../partners/service";
import { resolvePortalBaseUrl } from "../portal/service";
import { driveAccess } from "./drive";
import { getOwn, scopeOf } from "./scope";

const id = z.string().trim().min(1).max(300);
const officeOf = z.object({ officeId: id }).passthrough();
const ids = z.array(id).min(1, "Escolha ao menos um arquivo").max(DRIVE_MAX_SELECTION, `Escolha no máximo ${DRIVE_MAX_SELECTION} arquivos por vez`);
const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });
const accessOf = (ctx: PartnerContext) => driveAccess(scopeOf(ctx));
const refresh = () => revalidatePath("/portal-contador/documentos");

const changeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("renomear"), name: z.string().trim().min(1, "Informe o nome").max(200) }),
  z.object({ kind: z.literal("mover"), clientId: id.nullable().optional(), folder: id.optional(), competence: z.string().max(10).nullable().optional() }),
  z.object({ kind: z.literal("excluir") }),
  z.object({ kind: z.literal("restaurar") }),
]) as z.ZodType<FileChange>;

/** Renomeia, move, manda para a lixeira ou restaura um ou vários arquivos. */
export async function changeFilesAction(input: unknown): Promise<ActionResult<FilesOutcome>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.documentos.organizar", { officeId });
    const data = z.object({ ids, change: changeSchema }).parse(input);
    const outcome = await changeFiles(ctx.office.id, data.ids, data.change, actorOf(ctx), accessOf(ctx));
    refresh();
    return { ok: true, data: outcome };
  } catch (error) {
    return failAction(error, "Não foi possível alterar o arquivo", "portal-contador");
  }
}

export interface ShareResult {
  url: string;
  /** Mensagem pronta, com o endereço. */
  message: string;
  expiresOn: string;
  /** Conversa com o cliente, se ele tem telefone; sem ele, o WhatsApp pergunta para quem mandar. */
  whatsapp: string;
  email: string;
}

/** Cria o link e já devolve a mensagem pronta para o cliente. O endereço não pode ser visto de novo depois. */
export async function createShareAction(input: unknown): Promise<ActionResult<ShareResult>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.documentos.compartilhar", { officeId });
    const data = z.object({ ids, days: z.number().int() }).parse(input);
    const base = await resolvePortalBaseUrl();
    if (!base) throw new BusinessError("Endereço do sistema não configurado. Fale com a Intercert.");
    const share = await createShare(ctx.office.id, { fileIds: data.ids, days: data.days }, actorOf(ctx), accessOf(ctx));
    const client = share.clientId ? await getOwn<OfficeClient>(COLLECTIONS.partnerOfficeClients, scopeOf(ctx), share.clientId) : null;
    const url = `${base}${sharePath(share.token)}`;
    const message = shareMessage({ officeName: ctx.office.name, names: share.names, url, expiresOn: share.expiresOn });
    refresh();
    return {
      ok: true,
      data: {
        url,
        message,
        expiresOn: share.expiresOn,
        whatsapp: whatsappMessageHref(client?.phone, message),
        email: mailtoHref(client?.email ? [client.email] : [], `Documentos de ${ctx.office.name}`, message),
      },
    };
  } catch (error) {
    return failAction(error, "Não foi possível criar o link", "portal-contador");
  }
}

export async function revokeShareAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.documentos.compartilhar", { officeId });
    await revokeShare(ctx.office.id, z.object({ id }).parse(input).id, actorOf(ctx), accessOf(ctx));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível cancelar o link", "portal-contador");
  }
}

export async function saveFolderAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.documentos.configurar", { officeId });
    await saveFolder(ctx.office.id, z.object({ id: id.optional(), name: z.string().max(200), restricted: z.boolean() }).parse(input), actorOf(ctx));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível salvar a pasta", "portal-contador");
  }
}

export async function removeFolderAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.documentos.configurar", { officeId });
    await removeFolder(ctx.office.id, z.object({ id }).parse(input).id, actorOf(ctx));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível excluir a pasta", "portal-contador");
  }
}

/** Apaga de vez os arquivos escolhidos da lixeira ou a lixeira inteira. */
export async function purgeTrashAction(input: unknown): Promise<ActionResult<{ purged: number; more: boolean }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.documentos.configurar", { officeId });
    const data = await purgeTrash(ctx.office.id, z.object({ ids: z.union([z.literal("tudo"), ids]) }).parse(input).ids, actorOf(ctx));
    refresh();
    return { ok: true, data };
  } catch (error) {
    return failAction(error, "Não foi possível apagar", "portal-contador");
  }
}
