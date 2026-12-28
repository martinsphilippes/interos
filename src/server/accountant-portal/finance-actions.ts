"use server";
/**
 * Portal do Contador — ações do Financeiro do escritório (seção 8.6). O escritório é sempre o da sessão; o `officeId` da
 * tela só recusa quando o escritório ativo mudou em outra aba.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { PIX_KEY_TYPES } from "@/domain/banking";
import { isDayKey } from "@/domain/partners/bank-calendar";
import { MAX_FEE_CHANGES, matchFees, readFeeTable, type FeeMatch } from "@/domain/partners/office-fees";
import {
  ENTRY_KINDS,
  FEE_COMPETENCES,
  FINANCE_CATEGORY_KEYS,
  FREQUENCIES,
  MAX_BULK_ENTRIES,
  MAX_DESCRIPTION,
  MAX_DOCUMENT,
  MAX_NOTE,
  PAYMENT_METHODS,
  type EntryChange,
} from "@/domain/partners/office-finance";
import { whatsappMessageHref } from "@/domain/partners/office-drive";
import { BusinessError, failAction } from "../auth/errors";
import { requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { changeEntries, changeFollowing, createEntries, saveFees, saveFinancePreferences, savePix, setBalance, type EntryOutcome, type EntrySync } from "../partners/finance";
import { chargeClient } from "../partners/finance-charges";
import { readSheet } from "../partners/office-clients-sheet";
import type { PartnerActor } from "../partners/service";
import { resolvePortalBaseUrl } from "../portal/service";
import { feeSheetClients } from "./finance";
import { scopeOf } from "./scope";

const id = z.string().trim().min(1).max(300);
const officeOf = z.object({ officeId: id }).passthrough();
/** Seletor vazio na tela = não escolhido. */
const blank = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === "" || v === null ? undefined : v), schema.optional());
const day = z.string().refine(isDayKey, "Informe uma data válida");
const money = z.number("Informe o valor");
const method = blank(z.enum(PAYMENT_METHODS));
const reason = z.string().trim().max(300).optional();
const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });

function refresh() {
  revalidatePath("/portal-contador/financeiro", "layout");
  revalidatePath("/portal-contador");
}

const fields = z.object({
  description: z.string().trim().max(MAX_DESCRIPTION),
  category: z.enum(FINANCE_CATEGORY_KEYS, "Escolha a categoria"),
  amount: money,
  dueDate: day,
  clientId: blank(id),
  method,
  document: z.string().trim().max(MAX_DOCUMENT).optional(),
  note: z.string().trim().max(MAX_NOTE).optional(),
});
const createSchema = fields.extend({
  kind: z.enum(ENTRY_KINDS),
  repeat: z.object({ frequency: z.enum(FREQUENCIES), until: blank(day) }).optional(),
  installments: z.object({ count: z.number().int(), mode: z.enum(["total", "parcela"]), every: z.enum(FREQUENCIES) }).optional(),
  paidOn: blank(day),
});

export async function createEntryAction(input: unknown): Promise<ActionResult<{ created: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.financeiro.lancar", { officeId });
    const result = await createEntries(ctx.office.id, createSchema.parse(input), actorOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível lançar", "portal-contador");
  }
}

/** O aviso do cliente ("avisar") vem só do app dele. */
const changeSchema: z.ZodType<Exclude<EntryChange, { kind: "avisar" | "cobrar" }>> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("baixar"), on: day, amount: money.optional(), method, rest: z.enum(["aberto", "nada"]).optional() }),
  z.object({ kind: z.literal("reabrir") }),
  z.object({ kind: z.literal("cancelar"), reason }),
  z.object({ kind: z.literal("editar"), fields }),
  z.object({ kind: z.literal("negar_aviso") }),
]) as z.ZodType<Exclude<EntryChange, { kind: "avisar" | "cobrar" }>>;

/** Dá baixa, desfaz, cancela ou altera um ou vários lançamentos. */
export async function changeEntriesAction(input: unknown): Promise<ActionResult<EntryOutcome>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.financeiro.lancar", { officeId });
    const { ids, change } = z.object({ ids: z.array(id).min(1).max(MAX_BULK_ENTRIES, `No máximo ${MAX_BULK_ENTRIES} lançamentos por vez`), change: changeSchema }).parse(input);
    const outcome = await changeEntries(ctx.office.id, ids, change, actorOf(ctx));
    refresh();
    return { ok: true, data: outcome };
  } catch (error) {
    return failAction(error, "Não foi possível alterar o lançamento", "portal-contador");
  }
}

const followingSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("editar"), fields, until: day.nullable().optional() }), z.object({ kind: z.literal("cancelar"), reason })]);

/** Muda ou cancela este lançamento e os próximos da mesma repetição (ou das parcelas). */
export async function changeFollowingAction(input: unknown): Promise<ActionResult<EntrySync>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.financeiro.lancar", { officeId });
    const data = z.object({ id, change: followingSchema }).parse(input);
    const result = await changeFollowing(ctx.office.id, data.id, data.change, actorOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível alterar os próximos", "portal-contador");
  }
}

export interface ChargeResult {
  /** Conversa com o cliente, com a mensagem escrita; sem telefone no cadastro, o WhatsApp pergunta para quem mandar. */
  whatsapp: string;
  /** A mensagem leva o link com o Pix. */
  withPix: boolean;
}
/** Prepara a cobrança de tudo o que o cliente deve e anota em cada conta. */
export async function chargeClientAction(input: unknown): Promise<ActionResult<ChargeResult>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.financeiro.lancar", { officeId });
    const { clientId } = z.object({ clientId: id }).parse(input);
    const { message, phone, withPix } = await chargeClient(ctx.office, clientId, actorOf(ctx), await resolvePortalBaseUrl());
    refresh();
    return { ok: true, data: { whatsapp: whatsappMessageHref(phone, message), withPix } };
  } catch (error) {
    return failAction(error, "Não foi possível preparar a cobrança", "portal-contador");
  }
}

const feeChange = z.object({ clientId: id, amount: money.optional(), day: z.number().int().optional(), thirteenth: z.number().int().nullable().optional() });

/** Define, reajusta ou encerra honorários a partir de um mês. */
export async function saveFeesAction(input: unknown): Promise<ActionResult<EntrySync & { clients: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.financeiro.honorarios", { officeId });
    const { from, changes } = z.object({ from: z.string().max(7), changes: z.array(feeChange).max(MAX_FEE_CHANGES) }).parse(input);
    const result = await saveFees(ctx.office.id, from, changes, actorOf(ctx));
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    return failAction(error, "Não foi possível salvar os honorários", "portal-contador");
  }
}

/** Lê a planilha e diz o cliente e o valor de cada linha. Não grava: a tela preenche a lista para revisão. */
export async function readFeesFileAction(form: FormData): Promise<ActionResult<FeeMatch[]>> {
  try {
    const ctx = await requirePortalPermission("contador.financeiro.honorarios", { officeId: String(form.get("officeId") ?? "") });
    const file = form.get("arquivo");
    if (!file || typeof file === "string" || !file.size) throw new BusinessError("Escolha a planilha (.xlsx ou .csv).");
    const rows = await readSheet(file.name, Buffer.from(await file.arrayBuffer()), readFeeTable);
    if (!rows) throw new BusinessError('A planilha não tem as colunas esperadas. A primeira linha precisa ter "CPF ou CNPJ" (ou "Nome") e "Honorário". Baixe o modelo se preferir.');
    if (!rows.length) throw new BusinessError("A planilha tem o cabeçalho, mas nenhum cliente.");
    return { ok: true, data: matchFees(rows, await feeSheetClients(scopeOf(ctx))) };
  } catch (error) {
    return failAction(error, "Não foi possível ler a planilha", "portal-contador");
  }
}

/** Acerta o saldo do caixa com o do banco. */
export async function setBalanceAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.financeiro.ajustar", { officeId });
    await setBalance(ctx.office.id, z.object({ balance: z.number("Informe o saldo") }).parse(input).balance, actorOf(ctx));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível acertar o saldo", "portal-contador");
  }
}

export async function savePreferencesAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.financeiro.ajustar", { officeId });
    await saveFinancePreferences(ctx.office.id, z.object({ feeCompetence: z.enum(FEE_COMPETENCES), feeDay: z.number().int(), inApp: z.boolean() }).parse(input), actorOf(ctx));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível salvar os ajustes", "portal-contador");
  }
}

/** Cadastra, muda ou retira (null) a chave Pix do escritório. */
export async function savePixAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.financeiro.pix", { officeId });
    const { pix } = z.object({ pix: z.object({ kind: z.enum(PIX_KEY_TYPES), key: z.string().max(100), name: z.string().max(100), city: z.string().max(100) }).nullable() }).parse(input);
    await savePix(ctx.office.id, pix, actorOf(ctx));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível salvar a chave Pix", "portal-contador");
  }
}
