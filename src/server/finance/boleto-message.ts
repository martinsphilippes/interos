import "server-only";
/**
 * O texto da mensagem do boleto pelo WhatsApp do aparelho, guardado em `settings/mensagem_boleto` (regras em
 * src/domain/boleto-text.ts). É um só para a empresa: vale para todo mundo que envia, da próxima conversa em diante.
 */
import { createIfAbsent, getById, nowIso, update } from "@/server/db";
import { BusinessError } from "@/server/auth/error-classes";
import { auditChanges } from "@/server/audit";
import { emitEvent } from "@/server/events";
import { boletoTextProblem, DEFAULT_BOLETO_TEXT, normalizeBoletoText } from "@/domain/boleto-text";
import { COLLECTIONS, type Settings, type UserRef } from "@/domain/types";

const SETTING = "mensagem_boleto";
const SETTING_ID = `setting_${SETTING}`;

export interface CurrentBoletoText {
  text: string;
  /** Quem mudou por último; vazio enquanto ninguém editou. */
  changed?: { at: string; byName: string };
}

/** O texto em uso: o da empresa ou, sem ele, o padrão. */
export async function currentBoletoText(): Promise<CurrentBoletoText> {
  const value = (await getById<Settings>(COLLECTIONS.settings, SETTING_ID))?.value;
  if (!value) return { text: DEFAULT_BOLETO_TEXT };
  return { text: typeof value.text === "string" && value.text ? value.text : DEFAULT_BOLETO_TEXT, changed: { at: String(value.at), byName: String(value.byName) } };
}

/** Guarda o texto. Igual ao padrão, guarda só que é o padrão: ele continua acompanhando as melhorias do INTEROS. */
export async function saveBoletoText(input: string, actor: UserRef): Promise<void> {
  const text = normalizeBoletoText(input);
  const problem = boletoTextProblem(text);
  if (problem) throw new BusinessError(problem);
  const before = await currentBoletoText();
  if (text === before.text) return;
  const isDefault = text === DEFAULT_BOLETO_TEXT;
  const value = { text: isDefault ? null : text, at: nowIso(), byName: actor.name };
  const { created } = await createIfAbsent<Settings>(COLLECTIONS.settings, SETTING_ID, { key: SETTING, value, description: "Mensagem do boleto enviada pelo WhatsApp do aparelho." });
  if (!created) await update<Settings>(COLLECTIONS.settings, SETTING_ID, { value });
  await emitEvent({
    type: "settings.updated",
    actor,
    entity: { type: "setting", id: SETTING },
    title: `${actor.name} ${isDefault ? "voltou a mensagem dos boletos ao texto padrão" : "mudou a mensagem dos boletos"}`,
    payload: { kind: "setting", setting: SETTING, ...auditChanges({ text: before.text }, { text }, ["text"]) },
    timeline: false,
  });
}
