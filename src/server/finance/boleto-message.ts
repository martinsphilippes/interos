import "server-only";
/**
 * O texto da mensagem do boleto pelo WhatsApp do aparelho e a chave que varia as palavras dele, guardados em
 * `settings/mensagem_boleto` (regras em src/domain/boleto-text.ts e boleto-variation.ts). Valem para a empresa toda, da
 * próxima conversa em diante.
 */
import { createIfAbsent, getById, nowIso, update } from "@/server/db";
import { BusinessError } from "@/server/auth/error-classes";
import { auditChanges, type AuditPayload } from "@/server/audit";
import { emitEvent } from "@/server/events";
import { boletoTextProblem, DEFAULT_BOLETO_TEXT, normalizeBoletoText } from "@/domain/boleto-text";
import type { BoletoMessageText } from "@/domain/boleto-variation";
import { COLLECTIONS, type Settings, type UserRef } from "@/domain/types";

const SETTING = "mensagem_boleto";
const SETTING_ID = `setting_${SETTING}`;

export interface CurrentBoletoText extends BoletoMessageText {
  /** Quem mudou o texto por último; vazio enquanto ninguém editou. */
  changed?: { at: string; byName: string };
}

/** O texto em uso (o da empresa ou, sem ele, o padrão) e se ele varia de um cliente para outro. */
export async function currentBoletoText(): Promise<CurrentBoletoText> {
  const { text, at, byName, vary } = (await getById<Settings>(COLLECTIONS.settings, SETTING_ID))?.value ?? {};
  return { text: typeof text === "string" && text ? text : DEFAULT_BOLETO_TEXT, vary: vary === true, changed: at ? { at: String(at), byName: String(byName) } : undefined };
}

/** Grava só o que mudou (o texto não apaga a chave da variação, nem ela o texto) e registra quem mudou. */
async function change(value: Settings["value"], actor: UserRef, what: string, audit: AuditPayload): Promise<void> {
  const { created } = await createIfAbsent<Settings>(COLLECTIONS.settings, SETTING_ID, { key: SETTING, value, description: "Mensagem do boleto enviada pelo WhatsApp do aparelho." });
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
