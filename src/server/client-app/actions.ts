"use server";
/**
 * AppInter (seção 8.5) — ações do cliente do escritório. O primeiro argumento é sempre o endereço do app, que diz qual
 * cookie vale; quem é a pessoa e o que ela alcança saem do cookie, conferidos no banco (`requireAppAction`).
 *
 * Entrar (convite e código) é público por natureza: está nas isenções do catálogo.
 */
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { CODE_MINUTES, appPath } from "@/domain/partners/client-app";
import { MAX_ASK_ANSWER } from "@/domain/partners/client-app-asks";
import { MAX_TICKET_FILES, MAX_TICKET_TEXT, TICKET_KINDS } from "@/domain/partners/client-app-tickets";
import { emailIdentity } from "@/domain/phone";
import { clearAppSession, createAppSession, getAppContext, publicApp, requireAppAction, type AppContext } from "../auth/app-session";
import { BusinessError, failAction } from "../auth/errors";
import { acceptInvite, dropDevice, enterWithCode, saveDevice, sendLoginCode } from "../partners/client-app";
import { answerAsk } from "../partners/client-app-asks";
import { tellPayment } from "../partners/finance-charges";
import { markPaid, markSeen } from "../partners/client-app-files";
import { noticeAskAnswer, noticeTicket, settleTicket } from "../partners/client-app-news";
import { changeTicket, openTicket, replyTicket, type TicketAuthor } from "../partners/client-app-tickets";
import { askFor, getBill, openableFile, seesBills, visibleTicket } from "./data";

const TAG = "appinter";
const text = (max: number) => z.string().trim().max(max);
const idSchema = z.string().trim().min(1).max(300);
const endpointSchema = z.string().max(1000);
const slugOf = (slug: unknown) => z.string().max(60).parse(slug);
const authorOf = (ctx: AppContext): TicketAuthor => ({ side: "cliente", actor: { kind: "cliente", id: ctx.person.id, name: ctx.person.name }, access: { restricted: false } });
const refresh = (slug: string) => revalidatePath(appPath(slug), "layout");
const later = (what: string, run: () => Promise<unknown>) => after(() => run().catch((error) => console.error(`[${TAG}] ${what}`, error)));

// ---------------------------------------------------------------------------
// Entrar e sair
// ---------------------------------------------------------------------------

const OFF = "O aplicativo deste escritório não está disponível.";

/** Entra pelo convite. Por botão, e não ao abrir o link: o WhatsApp abre o endereço para montar a prévia. */
export async function enterByInviteAction(slug: unknown, token: unknown): Promise<ActionResult<null>> {
  try {
    const found = await publicApp(slugOf(slug));
    if (!found) throw new BusinessError(OFF);
    const person = await acceptInvite(found.app, z.string().max(200).parse(token));
    if (!person) throw new BusinessError("Este convite venceu ou já foi usado. Peça um novo ao escritório.");
    await createAppSession(found.app.id, found.office.id, person.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível entrar", TAG);
  }
}

/** Manda o código. A resposta é a mesma tenha o e-mail acesso ou não. */
export async function requestCodeAction(slug: unknown, email: unknown): Promise<ActionResult<{ minutes: number }>> {
  try {
    const found = await publicApp(slugOf(slug));
    if (!found) throw new BusinessError(OFF);
    const address = emailIdentity(text(200).parse(email));
    if (!address) throw new BusinessError("Confira o e-mail.");
    // Depois da resposta: o tempo dela também não pode dizer se o e-mail existe.
    later("o código de entrada não foi enviado", () => sendLoginCode(found.app, address, found.office.email));
    return { ok: true, data: { minutes: CODE_MINUTES } };
  } catch (error) {
    return failAction(error, "Não foi possível mandar o código", TAG);
  }
}

/** A recusa demora sempre o mesmo: o tempo dela não pode dizer se o e-mail tem acesso. */
const WRONG_CODE_MS = 500;

export async function enterByCodeAction(slug: unknown, email: unknown, code: unknown): Promise<ActionResult<null>> {
  const started = Date.now();
  try {
    const found = await publicApp(slugOf(slug));
    if (!found) throw new BusinessError(OFF);
    const person = await enterWithCode(found.app, text(200).parse(email), text(20).parse(code).replace(/\D/g, ""));
    if (!person) {
      await new Promise((resolve) => setTimeout(resolve, WRONG_CODE_MS - (Date.now() - started)));
      throw new BusinessError("Código errado ou vencido. Confira ou peça outro.");
    }
    await createAppSession(found.app.id, found.office.id, person.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível entrar", TAG);
  }
}

/** Sai do app neste aparelho, que para de receber os avisos (`endpoint`); na prévia do escritório, só da prévia. */
export async function leaveAppAction(slug: unknown, only?: unknown, endpoint?: unknown): Promise<ActionResult<null>> {
  try {
    const address = slugOf(slug);
    const preview = only === "previa";
    const device = preview ? undefined : endpointSchema.optional().parse(endpoint);
    const ctx = device ? await getAppContext(address) : null;
    // Os avisos primeiro: depois de sair, não haveria mais como tirá-los.
    if (device && ctx && !ctx.preview) await dropDevice(ctx.office.id, device);
    await clearAppSession(address, preview ? "previa" : undefined);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível sair", TAG);
  }
}

/** Renova o acesso de quem usa: o cookie só vence para quem ficou um ano sem abrir. */
export async function renewAppSessionAction(slug: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    if (ctx.renew) await createAppSession(ctx.app.id, ctx.office.id, ctx.person.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível renovar o acesso", TAG);
  }
}

// ---------------------------------------------------------------------------
// Documentos e pedidos
// ---------------------------------------------------------------------------

/** O cliente abriu a tela do documento: para o escritório, é a prova de entrega. */
export async function seeDocumentAction(slug: unknown, id: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    const file = await openableFile(ctx, idSchema.parse(id));
    if (file) await markSeen(file, ctx.person);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível registrar a leitura", TAG);
  }
}

export async function payDocumentAction(slug: unknown, id: unknown, paid: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    const file = await openableFile(ctx, idSchema.parse(id));
    if (!file) throw new BusinessError("Este documento não está mais disponível.");
    await markPaid(ctx.office.id, file.id, z.boolean().parse(paid), ctx.person);
    refresh(ctx.app.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível marcar a guia", TAG);
  }
}

/** "Já paguei" nas contas com o escritório (seção 8.6). Só avisa: quem dá baixa é o escritório, depois de conferir. */
export async function payBillsAction(slug: unknown, ids: unknown, paid: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    if (!seesBills(ctx)) throw new BusinessError("Esta conta não está mais disponível.");
    await tellPayment(ctx.office.id, [...ctx.clientIds], z.array(idSchema).min(1).max(100).parse(ids), z.boolean().parse(paid), ctx.person);
    refresh(ctx.app.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível avisar o escritório", TAG);
  }
}

const answerSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("escrever"), text: text(MAX_ASK_ANSWER) }), z.object({ kind: z.literal("nao_tenho"), reason: text(300).optional() })]);

/** Responde sem arquivo: por escrito, ou "não tenho", que tira o pedido da lista e leva o motivo ao escritório. */
export async function answerAskAction(slug: unknown, id: unknown, answer: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    const ask = await askFor(ctx, idSchema.parse(id));
    if (!ask) throw new BusinessError("Este pedido não existe mais.");
    const change = answerSchema.parse(answer);
    const answered = await answerAsk(ctx.office.id, ask.id, change, authorOf(ctx).actor);
    later("o escritório não foi avisado da resposta", () => noticeAskAnswer(ctx.office.id, answered, change.kind === "escrever" ? change.text : `Não tem${change.reason ? `: ${change.reason}` : "."}`));
    refresh(ctx.app.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível responder o pedido", TAG);
  }
}

// ---------------------------------------------------------------------------
// Solicitações
// ---------------------------------------------------------------------------

/** `requestId`: gerado na tela; mandar de novo o que já chegou não cria outra. */
const message = { text: text(MAX_TICKET_TEXT), fileIds: z.array(idSchema).max(MAX_TICKET_FILES), requestId: z.string().regex(/^[0-9a-f]{32}$/).optional() };
const newTicketSchema = z.object({ clientId: idSchema, kind: z.enum(TICKET_KINDS), aboutFileId: idSchema.optional(), billId: idSchema.optional(), ...message });

export async function openTicketAction(slug: unknown, input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    const data = newTicketSchema.parse(input);
    if (!ctx.clientIds.has(data.clientId)) throw new BusinessError("Empresa não encontrada.");
    const about = data.aboutFileId ? await openableFile(ctx, data.aboutFileId) : null;
    // O documento de que se fala é da empresa escolhida: senão, a conversa mostraria um ao outro.
    const aboutFile = about?.clientId === data.clientId ? { id: about.id, name: about.name } : undefined;
    const bill = data.billId ? await getBill(ctx, data.billId) : null;
    const billId = bill?.clientId === data.clientId ? bill.id : undefined;
    const ticket = await openTicket(ctx.office.id, { clientId: data.clientId, kind: data.kind, text: data.text, fileIds: data.fileIds, requestId: data.requestId, aboutFile, billId }, authorOf(ctx));
    later("o escritório não foi avisado da solicitação", () => noticeTicket(ctx.office.id, ticket));
    // Quem manda o comprovante está dizendo que pagou. A conta que já teve baixa não impede a conversa.
    if (billId)
      await tellPayment(ctx.office.id, [data.clientId], [billId], true, ctx.person).catch((error) => {
        if (!(error instanceof BusinessError)) throw error;
      });
    refresh(ctx.app.id);
    return { ok: true, data: { id: ticket.id } };
  } catch (error) {
    return failAction(error, "Não foi possível enviar a solicitação", TAG);
  }
}

export async function replyTicketAction(slug: unknown, id: unknown, input: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    const found = await visibleTicket(ctx, idSchema.parse(id));
    if (!found) throw new BusinessError("Solicitação não encontrada.");
    const ticket = await replyTicket(ctx.office.id, found.id, z.object(message).parse(input), authorOf(ctx));
    later("o escritório não foi avisado da resposta", () => noticeTicket(ctx.office.id, ticket));
    refresh(ctx.app.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível enviar a mensagem", TAG);
  }
}

/** Concluir ("já resolvi") ou marcar como lida. */
export async function changeTicketAction(slug: unknown, id: unknown, kind: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    const found = await visibleTicket(ctx, idSchema.parse(id));
    if (!found) throw new BusinessError("Solicitação não encontrada.");
    const change = z.enum(["concluir", "ler"]).parse(kind);
    await changeTicket(ctx.office.id, found.id, { kind: change }, authorOf(ctx));
    // Resolvida pelo cliente: o sino do escritório para de cobrar.
    if (change === "concluir") later("o aviso da solicitação não foi encerrado", () => settleTicket(ctx.office.id, found.id));
    refresh(ctx.app.id);
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível alterar a solicitação", TAG);
  }
}

// ---------------------------------------------------------------------------
// Avisos no aparelho
// ---------------------------------------------------------------------------

const deviceSchema = z.object({ endpoint: endpointSchema, p256dh: z.string().max(200), auth: z.string().max(100), key: z.string().max(200) });

export async function saveDeviceAction(slug: unknown, device: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    await saveDevice(ctx.office.id, ctx.person.id, deviceSchema.parse(device));
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível ligar os avisos", TAG);
  }
}

export async function dropDeviceAction(slug: unknown, endpoint: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireAppAction(slugOf(slug));
    await dropDevice(ctx.office.id, endpointSchema.parse(endpoint));
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível desligar os avisos", TAG);
  }
}
