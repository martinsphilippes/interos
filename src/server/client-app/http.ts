import "server-only";
/**
 * AppInter (seção 8.5): arquivos do app do cliente. As rotas (src/app/(cliente)/app/[office]/arquivos) só conferem a
 * sessão e chamam daqui. Ficam sob o endereço do app, e não em /api: é onde o cookie dele vale.
 *
 * O lugar do arquivo no DriveInter é decidido aqui, nunca pelo navegador: o do pedido, o do departamento da solicitação
 * ou o que o nome disser.
 */
import { after } from "next/server";
import { z } from "zod";
import { monthOf } from "@/domain/partners/bank-calendar";
import { APP_FILES_PER_DAY, APP_FILE_MAX_BYTES, appPath, loosePlace } from "@/domain/partners/client-app";
import { TICKET_KINDS, TICKET_KIND_DEFS } from "@/domain/partners/client-app-tickets";
import { GENERAL_FOLDER, isDepartment, opensInBrowser, type DrivePlace } from "@/domain/partners/office-drive";
import { formatBytes } from "@/domain/stored-files";
import { dateKey } from "@/lib/format";
import { BusinessError, isUserFacingError } from "../auth/errors";
import type { AppContext } from "../auth/app-session";
import { htmlErrorPage, readBodyLimited, wantsHtml } from "../files/http";
import { answerAsk } from "../partners/client-app-asks";
import { markSeen } from "../partners/client-app-files";
import { noticeClientFiles } from "../partners/client-app-news";
import { DRIVE_MAX_PART_BYTES, cancelUpload, completeUpload, putPart, startUpload, type FinishedUpload, type StartedUpload } from "../partners/drive";
import { fileResponse } from "../partners/drive-content";
import type { PartnerActor } from "../partners/service";
import { askFor, openableFile, ownFolders, ownUpload, sentToday, visibleTicket } from "./data";

type Refusal = { error: string; status: number };
export const isRefusal = (v: AppContext | Refusal): v is Refusal => "error" in v;

const actorOf = (ctx: AppContext): PartnerActor => ({ kind: "cliente", id: ctx.person.id, name: ctx.person.name });
export const refuse = (error: string, status = 400): Response => Response.json({ ok: false, error }, { status });

async function answer(fallback: string, run: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json({ ok: true, data: (await run()) ?? null });
  } catch (error) {
    if (isUserFacingError(error)) return refuse(error.message);
    console.error(`[appinter] ${fallback}`, error);
    return refuse(fallback, 500);
  }
}

const id = z.string().trim().min(1).max(300);
/** Para onde vai: a resposta de um pedido, uma conversa (nova ou não) ou o cliente mandando por conta própria. */
const target = z.union([z.object({ askId: id }), z.object({ ticketId: id }), z.object({ clientId: id, kind: z.enum(TICKET_KINDS) }), z.object({ clientId: id })]);
const startSchema = z.object({ name: z.string().min(1).max(300), size: z.number().int().positive(), sha256: z.string().max(80), to: target });

interface Destination {
  place: DrivePlace;
  askId?: string;
  /** O lugar foi escolhido pelo escritório: pode ser uma pasta reservada, que a pessoa não vê listada. */
  chosen: boolean;
}

async function destination(ctx: AppContext, to: z.infer<typeof target>, name: string, today: string): Promise<Destination> {
  if ("askId" in to) {
    const ask = await askFor(ctx, to.askId);
    if (!ask) throw new BusinessError("Este pedido não existe mais. Volte e veja os pedidos em aberto.");
    const own = await ownFolders(ctx.office.id);
    // A pasta pode ter sido excluída depois do pedido.
    const folder = isDepartment(ask.folder) || own.some((f) => f.id === ask.folder) ? ask.folder : GENERAL_FOLDER;
    return { place: { clientId: ask.clientId, folder, competence: ask.competence }, askId: ask.id, chosen: true };
  }
  if ("ticketId" in to) {
    const ticket = await visibleTicket(ctx, to.ticketId);
    if (!ticket) throw new BusinessError("Solicitação não encontrada.");
    return { place: { clientId: ticket.clientId, folder: ticket.department, competence: monthOf(today) }, chosen: false };
  }
  if (!ctx.clientIds.has(to.clientId)) throw new BusinessError("Empresa não encontrada.");
  if ("kind" in to) return { place: { clientId: to.clientId, folder: TICKET_KIND_DEFS[to.kind].department, competence: monthOf(today) }, chosen: false };
  return { place: loosePlace({ name, clientId: to.clientId, own: await ownFolders(ctx.office.id), person: ctx.person, today }), chosen: false };
}

/** Abre o envio. O lugar volta só para a mensagem de "guardado em". */
export async function openAppUpload(ctx: AppContext, request: Request): Promise<Response> {
  const body = startSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return refuse("Dados do arquivo inválidos.");
  const { to, ...file } = body.data;
  return answer("Não foi possível começar o envio.", async (): Promise<StartedUpload> => {
    if (file.size > APP_FILE_MAX_BYTES) throw new BusinessError(`O arquivo tem ${formatBytes(file.size)}; o limite é ${formatBytes(APP_FILE_MAX_BYTES)}.`);
    const now = new Date();
    const today = dateKey(now);
    const [{ place, askId, chosen }, sent] = await Promise.all([destination(ctx, to, file.name, today), sentToday(ctx, today)]);
    if (sent >= APP_FILES_PER_DAY) throw new BusinessError(`Você já mandou ${sent} arquivos hoje. Continue amanhã ou fale com o escritório.`);
    return startUpload(ctx.office.id, { ...file, ...place }, actorOf(ctx), { restricted: chosen }, now, { askId });
  });
}

export async function receiveAppPart(ctx: AppContext, request: Request, fileId: string): Promise<Response> {
  const part = new URL(request.url).searchParams.get("parte") ?? "";
  if (!/^\d{1,3}$/.test(part)) return refuse("Parte do arquivo inválida.");
  const bytes = await readBodyLimited(request, DRIVE_MAX_PART_BYTES);
  if (!bytes) return refuse("Parte do arquivo maior que o permitido.", 413);
  return answer("Não foi possível guardar esta parte do arquivo.", () => putPart(ctx.office.id, fileId, Number(part), bytes, actorOf(ctx)));
}

const finishSchema = z.object({ to: target });

/** Conclui o envio e, se era resposta a um pedido, marca o pedido como recebido. */
export async function finishAppUpload(ctx: AppContext, request: Request, fileId: string): Promise<Response> {
  const body = finishSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return refuse("Dados do arquivo inválidos.");
  const { to } = body.data;
  return answer("Não foi possível concluir o envio.", async (): Promise<FinishedUpload> => {
    // Só o próprio envio ou o que a pessoa já vê: a conclusão responde com o nome do arquivo.
    const file = (await ownUpload(ctx, fileId)) ?? (await openableFile(ctx, fileId));
    if (!file) throw new BusinessError("Arquivo não encontrado. Mande de novo.");
    const done = await completeUpload(ctx.office.id, fileId, actorOf(ctx), { restricted: true });
    if ("askId" in to) {
      const ask = await askFor(ctx, to.askId);
      if (ask && file.clientId === ask.clientId) await answerAsk(ctx.office.id, ask.id, { kind: "receber", fileIds: [fileId] }, actorOf(ctx));
    }
    // O anexo de uma conversa avisa pela mensagem.
    if (!("ticketId" in to) && !("kind" in to) && file.clientId) {
      const { clientId, folder } = file;
      after(() => noticeClientFiles(ctx.office.id, clientId, folder).catch((error) => console.error("[appinter] o escritório não foi avisado do documento", error)));
    }
    return done;
  });
}

export const cancelAppUpload = (ctx: AppContext, fileId: string): Promise<Response> => answer("Não foi possível cancelar o envio.", () => cancelUpload(ctx.office.id, fileId, actorOf(ctx)));

/** Erro de quem abriu um arquivo: página legível, com as cores do app; JSON quando foi a tela que chamou. */
export function appFileError(slug: string, request: Request, status: number, message: string): Response {
  return wantsHtml(request) ? htmlErrorPage(status, message, { href: appPath(slug), label: "Voltar" }, "clara") : refuse(message, status);
}

/** Abre no navegador o que ele mostra; o resto, e `?download=1`, baixa. Abrir é o que marca "visto" para o escritório. */
export async function sendAppFile(ctx: AppContext, request: Request, fileId: string): Promise<Response> {
  try {
    const file = await openableFile(ctx, fileId);
    if (!file) return appFileError(ctx.app.id, request, 404, "Este documento não está mais disponível.");
    const response = await fileResponse(file, new URL(request.url).searchParams.get("download") === "1" || !opensInBrowser(file.mimeType));
    if (!ctx.preview) after(() => markSeen(file, ctx.person).catch((error) => console.error("[appinter] a leitura não foi registrada", error)));
    return response;
  } catch (error) {
    console.error("[appinter] o arquivo não abriu", error);
    return appFileError(ctx.app.id, request, 503, isUserFacingError(error) ? error.message : "Não foi possível abrir o documento. Tente de novo.");
  }
}
