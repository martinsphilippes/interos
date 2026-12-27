"use server";
/**
 * Portal do Contador — ações do AppInter (seção 8.5), do lado do escritório: pedidos, documentos no app, solicitações,
 * acessos e ajustes. O escritório é sempre o da sessão; o `officeId` da tela só recusa quando o escritório ativo mudou em
 * outra aba. O que avisa alguém sai depois da resposta: a tela não espera o e-mail nem o celular do cliente.
 */
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { COLLECTIONS, type ActionResult } from "@/domain/types";
import { LOGO_MAX_CHARS, MAX_INVITES, MAX_PERSON_CLIENTS, appPath, type AppPerson } from "@/domain/partners/client-app";
import { ASK_RECURRENCES, MAX_ASK_NOTE, MAX_ASK_TITLE, MAX_NEW_ASKS, type AskChange, type AskRuleInput } from "@/domain/partners/client-app-asks";
import { INACTIVE_CLIENT, reachOf, type Reach } from "@/domain/partners/client-app-office";
import { MAX_TICKET_FILES, MAX_TICKET_TEXT, TICKET_KINDS } from "@/domain/partners/client-app-tickets";
import { MAX_OFFICE_CLIENTS, OFFICE_DEPARTMENTS, TAX_REGIMES, type OfficeClient } from "@/domain/partners/office-clients";
import { DRIVE_MAX_SELECTION } from "@/domain/partners/office-drive";
import { DUE_ADJUSTS, DUE_KINDS } from "@/domain/partners/office-tasks";
import { createAppPreview } from "../auth/app-session";
import { BusinessError, failAction } from "../auth/errors";
import { requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { NO_APP, appOf, editPerson, grantAccess, inviteClients, reinvite, saveApp, setPersonActive, type BulkInvite, type Invited } from "../partners/client-app";
import { addStarterAsks, changeAsks, createAsks, removeAskRule, removeAsks, saveAskRule, setAskRuleActive, syncOfficeAsks, type AskOutcome, type AskSync } from "../partners/client-app-asks";
import { publishFiles } from "../partners/client-app-files";
import { readersOf, settleTicket, tellAsks, tellPublished, tellTicket } from "../partners/client-app-news";
import { changeTicket, openTicket, replyTicket, taskFromTicket, type TicketAuthor, type TicketChange } from "../partners/client-app-tickets";
import { changeFiles, type FilesOutcome } from "../partners/drive";
import type { PartnerActor } from "../partners/service";
import { driveAccess } from "./drive";
import { getOwn, scopeOf } from "./scope";

const id = z.string().trim().min(1).max(300);
const officeOf = z.object({ officeId: id }).passthrough();
const text = (max: number) => z.string().trim().max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida");
const department = z.enum(OFFICE_DEPARTMENTS);
/** Seletor vazio na tela = não escolhido. */
const optionalId = z.preprocess((v) => (v === "" ? undefined : v), id.optional());
const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });
const accessOf = (ctx: PartnerContext) => driveAccess(scopeOf(ctx));
const authorOf = (ctx: PartnerContext): TicketAuthor => ({ side: "escritorio", actor: actorOf(ctx), access: accessOf(ctx) });

function refresh(...others: string[]) {
  for (const path of ["/portal-contador/app", "/portal-contador", ...others]) revalidatePath(path);
}

/** Depois de responder: avisa o cliente ou põe os pedidos em dia. Se falhar, a tela já está certa e o resumo do dia cobre. */
function later(what: string, run: () => Promise<unknown>) {
  after(() => run().then(() => undefined, (error) => console.error(`[appinter] ${what}`, error)));
}
/** Quem ganha ou perde o acesso muda de quais clientes o escritório pede documento todo mês. */
const syncAsksAfter = (ctx: PartnerContext) => later("pedidos não acompanharam os acessos", () => syncOfficeAsks(ctx.office.id));

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

const askSchema = z.object({
  title: text(MAX_ASK_TITLE),
  note: text(MAX_ASK_NOTE).optional(),
  folder: id,
  competence: z.string().max(10).nullable(),
  dueDate: day,
  clientIds: z.array(id).min(1, "Escolha ao menos um cliente").max(MAX_NEW_ASKS, `Peça a até ${MAX_NEW_ASKS} clientes por vez`),
});

/** Pede um documento a um ou vários clientes e avisa quem usa o app. */
export async function createAsksAction(input: unknown): Promise<ActionResult<{ created: number; reach: Reach }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.atender", { officeId });
    const asks = await createAsks(ctx.office.id, askSchema.parse(input), actorOf(ctx), accessOf(ctx));
    const reach = reachOf(await readersOf(ctx.office.id), asks);
    later("o pedido não foi avisado", () => tellAsks(ctx.office.id, asks));
    refresh();
    return { ok: true, data: { created: asks.length, reach } };
  } catch (error) {
    return failAction(error, "Não foi possível fazer o pedido", "portal-contador");
  }
}

const askChange: z.ZodType<AskChange> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("receber_fora") }),
  z.object({ kind: z.literal("dispensar"), reason: text(300).optional() }),
  z.object({ kind: z.literal("devolver"), reason: text(300) }),
  z.object({ kind: z.literal("reabrir") }),
  z.object({ kind: z.literal("alterar"), title: text(MAX_ASK_TITLE), note: text(MAX_ASK_NOTE).optional(), dueDate: day }),
]) as z.ZodType<AskChange>;

export interface AskChangeResult {
  changed: number;
  refused: AskOutcome["refused"];
}

/** Muda um ou vários pedidos (recebido por fora, dispensar, devolver, reabrir, alterar). A devolução avisa o cliente. */
export async function changeAsksAction(input: unknown): Promise<ActionResult<AskChangeResult>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.atender", { officeId });
    const { ids, change } = z.object({ ids: z.array(id).min(1).max(DRIVE_MAX_SELECTION, `Escolha no máximo ${DRIVE_MAX_SELECTION} pedidos por vez`), change: askChange }).parse(input);
    const outcome = await changeAsks(ctx.office.id, ids, change, actorOf(ctx), accessOf(ctx));
    if (change.kind === "devolver") later("a devolução não foi avisada", () => tellAsks(ctx.office.id, outcome.changed));
    refresh();
    return { ok: true, data: { changed: outcome.changed.length, refused: outcome.refused } };
  } catch (error) {
    return failAction(error, "Não foi possível mudar o pedido", "portal-contador");
  }
}

export async function removeAsksAction(input: unknown): Promise<ActionResult<{ removed: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.atender", { officeId });
    const { ids } = z.object({ ids: z.array(id).min(1).max(DRIVE_MAX_SELECTION) }).parse(input);
    const removed = await removeAsks(ctx.office.id, ids, actorOf(ctx), accessOf(ctx));
    refresh();
    return { ok: true, data: { removed } };
  } catch (error) {
    return failAction(error, "Não foi possível excluir o pedido", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Pedidos que se repetem
// ---------------------------------------------------------------------------

const ruleSchema: z.ZodType<AskRuleInput> = z.object({
  title: text(MAX_ASK_TITLE),
  note: text(MAX_ASK_NOTE).optional(),
  folder: id,
  recurrence: z.enum(ASK_RECURRENCES),
  due: z.object({
    kind: z.enum(DUE_KINDS),
    day: z.number().int().optional(),
    adjust: z.enum(DUE_ADJUSTS).optional(),
    saturday: z.boolean().optional(),
    monthsAfter: z.number().int().optional(),
    month: z.number().int().optional(),
    yearsAfter: z.number().int().optional(),
  }),
  audience: z.object({ mode: z.enum(["filtro", "clientes"]), regimes: z.array(z.enum(TAX_REGIMES)).max(TAX_REGIMES.length), tags: z.array(text(60)).max(30), clientIds: z.array(id).max(MAX_OFFICE_CLIENTS) }),
});

export async function saveAskRuleAction(input: unknown): Promise<ActionResult<AskSync>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.configurar", { officeId });
    const data = z.object({ id: optionalId, rule: ruleSchema }).parse(input);
    const result = await saveAskRule(ctx.office.id, data.id, data.rule, actorOf(ctx), accessOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível salvar o pedido", "portal-contador");
  }
}

export async function setAskRuleActiveAction(input: unknown): Promise<ActionResult<AskSync>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.configurar", { officeId });
    const data = z.object({ id, active: z.boolean() }).parse(input);
    const result = await setAskRuleActive(ctx.office.id, data.id, data.active, actorOf(ctx), accessOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível mudar o pedido", "portal-contador");
  }
}

export async function removeAskRuleAction(input: unknown): Promise<ActionResult<AskSync>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.configurar", { officeId });
    const result = await removeAskRule(ctx.office.id, z.object({ id }).parse(input).id, actorOf(ctx), accessOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível excluir o pedido", "portal-contador");
  }
}

export async function addStarterAsksAction(input: unknown): Promise<ActionResult<AskSync & { rules: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.configurar", { officeId });
    const result = await addStarterAsks(ctx.office.id, z.object({ keys: z.array(id).max(50) }).parse(input).keys, actorOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível adicionar os pedidos", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Documentos no app
// ---------------------------------------------------------------------------

const publishItem = z.object({ id, dueDate: day.optional(), amount: z.number().positive().max(1e9).optional(), payCode: text(600).optional() });
const publishSchema = z.object({
  items: z
    .array(publishItem)
    .min(1, "Escolha ao menos um arquivo")
    .max(DRIVE_MAX_SELECTION, `Escolha no máximo ${DRIVE_MAX_SELECTION} arquivos por vez`),
});

export interface PublishResult extends FilesOutcome {
  /** Dos que entraram no app agora, quem vai ser avisado e quais clientes ainda não usam o app. */
  reach: Reach;
  /** Quantos entraram agora; os demais só foram corrigidos. */
  fresh: number;
}

/** Põe arquivos no app do cliente e avisa quem usa, ou corrige o vencimento, o valor e o código dos que já estão lá. */
export async function publishFilesAction(input: unknown): Promise<ActionResult<PublishResult>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.publicar", { officeId });
    if (!(await appOf(ctx.office.id))) throw new BusinessError(NO_APP);
    const { fresh, changed, refused } = await publishFiles(ctx.office.id, publishSchema.parse(input).items, actorOf(ctx), accessOf(ctx));
    const reach = reachOf(await readersOf(ctx.office.id), fresh);
    if (fresh.length) later("o documento não foi avisado", () => tellPublished(ctx.office.id, fresh));
    refresh("/portal-contador/documentos");
    return { ok: true, data: { changed, refused, reach, fresh: fresh.length } };
  } catch (error) {
    return failAction(error, "Não foi possível pôr no app", "portal-contador");
  }
}

export async function unpublishFilesAction(input: unknown): Promise<ActionResult<FilesOutcome>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.publicar", { officeId });
    const { ids } = z.object({ ids: z.array(id).min(1).max(DRIVE_MAX_SELECTION) }).parse(input);
    const outcome = await changeFiles(ctx.office.id, ids, { kind: "despublicar" }, actorOf(ctx), accessOf(ctx));
    refresh("/portal-contador/documentos");
    return { ok: true, data: outcome };
  } catch (error) {
    return failAction(error, "Não foi possível tirar do app", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Solicitações
// ---------------------------------------------------------------------------

const messageSchema = z.object({ text: text(MAX_TICKET_TEXT), fileIds: z.array(id).max(MAX_TICKET_FILES, `No máximo ${MAX_TICKET_FILES} arquivos por mensagem`).default([]), guides: z.array(publishItem).max(MAX_TICKET_FILES).optional() });

/** O escritório começa a conversa. */
export async function openClientTicketAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.atender", { officeId });
    const data = messageSchema.extend({ clientId: id, kind: z.enum(TICKET_KINDS), subject: text(200).optional() }).parse(input);
    const ticket = await openTicket(ctx.office.id, data, authorOf(ctx));
    later("a solicitação não foi avisada", () => tellTicket(ctx.office.id, ticket));
    refresh();
    return { ok: true, data: { id: ticket.id } };
  } catch (error) {
    return failAction(error, "Não foi possível mandar a mensagem", "portal-contador");
  }
}

/** Responde ao cliente; com `close`, responde e conclui; com `replaces`, a guia nova toma o lugar da vencida no app. */
export async function replyClientTicketAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.atender", { officeId });
    const data = messageSchema.extend({ id, close: z.boolean().optional(), replaces: z.boolean().optional() }).parse(input);
    const ticket = await replyTicket(ctx.office.id, data.id, data, authorOf(ctx));
    later("a resposta não foi avisada", async () => {
      await settleTicket(ctx.office.id, ticket.id);
      await tellTicket(ctx.office.id, ticket);
    });
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível responder", "portal-contador");
  }
}

const ticketChange = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("concluir") }),
  z.object({ kind: z.literal("reabrir") }),
  z.object({ kind: z.literal("ler") }),
  z.object({ kind: z.literal("atribuir"), assigneeId: id.nullable() }),
  z.object({ kind: z.literal("departamento"), department }),
]) satisfies z.ZodType<TicketChange>;

/** Conclui, reabre, passa a outra pessoa ou departamento, ou marca como lida. */
export async function changeClientTicketAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.atender", { officeId });
    const data = z.object({ id, change: ticketChange }).parse(input);
    const ticket = await changeTicket(ctx.office.id, data.id, data.change, authorOf(ctx));
    if (data.change.kind === "concluir")
      later("a conclusão não foi avisada", async () => {
        await settleTicket(ctx.office.id, ticket.id);
        await tellTicket(ctx.office.id, ticket);
      });
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a solicitação", "portal-contador");
  }
}

/** Cria no TaskInter a tarefa que resolve a solicitação. */
export async function createTicketTaskAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    await requirePortalPermission("contador.app.atender", { officeId });
    const ctx = await requirePortalPermission("contador.tarefas.executar", { officeId });
    const data = z.object({ id, title: text(160), department, dueDate: day, assigneeId: optionalId, note: text(2000).optional() }).parse(input);
    await taskFromTicket(ctx.office.id, data.id, data, actorOf(ctx));
    refresh("/portal-contador/tarefas");
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível criar a tarefa", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Acessos
// ---------------------------------------------------------------------------

const personSchema = z.object({
  name: text(200),
  phone: text(40).optional(),
  email: text(200).optional(),
  folders: z.array(id).max(60).nullable(),
  reserved: z.boolean().optional(),
  clientIds: z.array(id).min(1, "Escolha ao menos um cliente").max(MAX_PERSON_CLIENTS, `Uma pessoa pode acompanhar até ${MAX_PERSON_CLIENTS} clientes`),
});

/** Dá acesso a alguém do cliente. O endereço do convite só existe nesta resposta. */
export async function grantAccessAction(input: unknown): Promise<ActionResult<Invited & { existing: boolean }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.convidar", { officeId });
    const invited = await grantAccess(ctx.office.id, personSchema.parse(input), actorOf(ctx), accessOf(ctx));
    syncAsksAfter(ctx);
    refresh();
    return { ok: true, data: invited };
  } catch (error) {
    return failAction(error, "Não foi possível dar o acesso", "portal-contador");
  }
}

/** Convida de uma vez o contato de vários clientes. */
export async function inviteClientsAction(input: unknown): Promise<ActionResult<BulkInvite>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.convidar", { officeId });
    const { clientIds } = z.object({ clientIds: z.array(id).min(1, "Escolha ao menos um cliente").max(MAX_INVITES, `Convide até ${MAX_INVITES} clientes por vez`) }).parse(input);
    const result = await inviteClients(ctx.office.id, clientIds, actorOf(ctx), accessOf(ctx));
    if (result.invites.length) syncAsksAfter(ctx);
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível convidar", "portal-contador");
  }
}

/** Muda o acesso de alguém. Quando a mudança tira a pessoa do app (contato trocado, por exemplo), devolve o convite novo. */
export async function editAccessAction(input: unknown): Promise<ActionResult<Invited | null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.convidar", { officeId });
    const renewed = await editPerson(ctx.office.id, personSchema.extend({ id }).parse(input), actorOf(ctx), accessOf(ctx));
    syncAsksAfter(ctx);
    refresh();
    return { ok: true, data: renewed };
  } catch (error) {
    return failAction(error, "Não foi possível mudar o acesso", "portal-contador");
  }
}

/** Convite novo: quem perdeu o link, trocou de celular ou ainda não entrou. */
export async function reinviteAction(input: unknown): Promise<ActionResult<Invited>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.convidar", { officeId });
    const invited = await reinvite(ctx.office.id, z.object({ id }).parse(input).id, actorOf(ctx), accessOf(ctx));
    refresh();
    return { ok: true, data: invited };
  } catch (error) {
    return failAction(error, "Não foi possível convidar", "portal-contador");
  }
}

/** Encerra o acesso na hora, em todos os aparelhos, ou o devolve. */
export async function setAccessActiveAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.convidar", { officeId });
    const data = z.object({ id, active: z.boolean() }).parse(input);
    await setPersonActive(ctx.office.id, data.id, data.active, actorOf(ctx), accessOf(ctx));
    syncAsksAfter(ctx);
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar o acesso", "portal-contador");
  }
}

/** Abre o app como o cliente vê, por 30 minutos e só para olhar. Devolve o endereço para a aba nova. */
export async function previewAppAction(input: unknown): Promise<ActionResult<{ url: string }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.ver-como", { officeId });
    const data = z.object({ clientId: id, personId: optionalId }).parse(input);
    const scope = scopeOf(ctx);
    const [app, client, person] = await Promise.all([
      appOf(ctx.office.id),
      getOwn<OfficeClient>(COLLECTIONS.partnerOfficeClients, scope, data.clientId),
      data.personId ? getOwn<AppPerson>(COLLECTIONS.partnerAppPeople, scope, data.personId) : null,
    ]);
    if (!app) throw new BusinessError(NO_APP);
    if (client?.status !== "ativo") throw new BusinessError(INACTIVE_CLIENT);
    if (data.personId && person?.status !== "ativo") throw new BusinessError("Esta pessoa não tem mais acesso. Recarregue a página.");
    await createAppPreview({ slug: app.id, officeId: ctx.office.id, clientId: client.id, personId: person?.id, by: ctx.user.id });
    return { ok: true, data: { url: appPath(app.id) } };
  } catch (error) {
    return failAction(error, "Não foi possível abrir o app", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------------

/** Cria o app do escritório ou muda o endereço, o nome, a cor, a logo e o WhatsApp. */
export async function saveAppAction(input: unknown): Promise<ActionResult<{ slug: string; created: boolean }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.app.configurar", { officeId });
    const data = z.object({ name: text(200), slug: text(100), color: text(20), whatsapp: text(40).optional(), logo: z.string().max(LOGO_MAX_CHARS, "A logo ficou grande demais. Use uma imagem mais simples.").nullable().optional() }).parse(input);
    const result = await saveApp(ctx.office.id, data, actorOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível salvar o app", "portal-contador");
  }
}
