import "server-only";
/**
 * As mensagens do boleto que a empresa escreve, guardadas em `settings/mensagem_boleto` e válidas para todos que enviam:
 * o texto do WhatsApp do aparelho, com a chave que varia as palavras (regras em src/domain/boleto-text.ts e
 * boleto-variation.ts), e o texto da Meta (src/domain/boleto-meta-text.ts), que só sai depois de aprovado por ela.
 */
import { createIfAbsent, getById, nowIso, update } from "@/server/db";
import { BusinessError } from "@/server/auth/error-classes";
import { auditChanges, type AuditPayload } from "@/server/audit";
import { emitEvent } from "@/server/events";
import { DEFAULT_BOLETO_META_TEXT } from "@/domain/boleto-meta-text";
import { boletoTextProblem, DEFAULT_BOLETO_TEXT, normalizeBoletoText } from "@/domain/boleto-text";
import type { BoletoMessageText } from "@/domain/boleto-variation";
import { COLLECTIONS, type Settings, type UserRef } from "@/domain/types";

const SETTING = "mensagem_boleto";
const SETTING_ID = `setting_${SETTING}`;

interface Changed {
  /** Quem mudou o texto por último; vazio enquanto ninguém editou. */
  changed?: { at: string; byName: string };
}
export type CurrentBoletoText = BoletoMessageText & Changed;
export type CurrentBoletoMetaText = { text: string } & Changed;

const saved = async (): Promise<Settings["value"]> => (await getById<Settings>(COLLECTIONS.settings, SETTING_ID))?.value ?? {};
const changedBy = (at: unknown, byName: unknown): Changed["changed"] => (at ? { at: String(at), byName: String(byName) } : undefined);

/** O texto em uso (o da empresa ou, sem ele, o padrão) e se ele varia de um cliente para outro. */
export async function currentBoletoText(): Promise<CurrentBoletoText> {
  const { text, at, byName, vary } = await saved();
  return { text: typeof text === "string" && text ? text : DEFAULT_BOLETO_TEXT, vary: vary === true, changed: changedBy(at, byName) };
}

/** O texto da via da Meta: o da empresa ou, sem ele, o padrão. */
export async function currentBoletoMetaText(): Promise<CurrentBoletoMetaText> {
  const { metaText, metaAt, metaByName } = await saved();
  return { text: typeof metaText === "string" && metaText ? metaText : DEFAULT_BOLETO_META_TEXT, changed: changedBy(metaAt, metaByName) };
}

/** Grava só o que mudou (um texto não apaga o outro nem a chave da variação) e registra quem mudou. */
async function change(value: Settings["value"], actor: UserRef, what: string, audit: AuditPayload): Promise<void> {
  const { created } = await createIfAbsent<Settings>(COLLECTIONS.settings, SETTING_ID, { key: SETTING, value, description: "Mensagens do boleto enviadas pelo WhatsApp (pelo aparelho e pela Meta)." });
  if (!created) await update<Settings>(COLLECTIONS.settings, SETTING_ID, { value });
  await emitEvent({ type: "settings.updated", actor, entity: { type: "setting", id: SETTING }, title: `${actor.name} ${what}`, payload: { kind: "setting", setting: SETTING, ...audit }, timeline: false });
}

/** Guarda o texto. Igual ao padrão, guarda só que é o padrão: ele continua acompanhando as melhorias do INTEROS. */
export async function saveBoletoText(input: string, actor: UserRef): Promise<void> {
  const text = normalizeBoletoText(input);
  const problem = boletoTextProblem(text);
  if (problem) throw new BusinessError(problem);
  const before = await currentBoletoText();
  if (text === before.text) return;
  const isDefault = text === DEFAULT_BOLETO_TEXT;
  const what = isDefault ? "voltou a mensagem dos boletos ao texto padrão" : "mudou a mensagem dos boletos";
  await change({ text: isDefault ? null : text, at: nowIso(), byName: actor.name }, actor, what, auditChanges({ text: before.text }, { text }, ["text"]));
}

/** Liga ou desliga a variação das palavras. */
export async function saveBoletoVariation(vary: boolean, actor: UserRef): Promise<void> {
  const before = await currentBoletoText();
  if (vary === before.vary) return;
  await change({ vary }, actor, `${vary ? "ligou" : "desligou"} a variação das palavras na mensagem dos boletos`, auditChanges({ vary: before.vary }, { vary }, ["vary"]));
}

/**
 * Guarda o texto da via da Meta, já conferido e aceito por ela para análise (`saveBoletoMetaMessage`). Fica inteiro mesmo
 * igual ao padrão: ele não pode mudar junto com o INTEROS sem outra aprovação.
 */
export async function saveBoletoMetaText(text: string, actor: UserRef): Promise<void> {
  const before = await currentBoletoMetaText();
  if (text === before.text) return;
  await change({ metaText: text, metaAt: nowIso(), metaByName: actor.name }, actor, "mudou a mensagem dos boletos pela Meta", auditChanges({ metaText: before.text }, { metaText: text }, ["metaText"]));
}
