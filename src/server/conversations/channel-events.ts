import "server-only";
/**
 * Registros técnicos dos canais (coleção channel_events): cada aviso do provedor e o que o INTEROS fez com ele —
 * processado, repetido ignorado, recusado por assinatura, falha. Contato sempre mascarado; nunca o texto da mensagem.
 * Gravar o registro nunca derruba o webhook (falha vai só para o log).
 */
import { create, nowIso } from "@/server/db";
import { COLLECTIONS, type ChannelEvent } from "@/domain/types";
import { isPhoneOrEmail } from "@/domain/channels";
import { maskEmail, maskPhone } from "@/domain/phone";

/** Quanto tempo os registros ficam guardados. */
export const CHANNEL_EVENT_RETENTION_DAYS = 30;

export type ChannelEventInput = Omit<ChannelEvent, "id" | "organizationId" | "createdAt" | "updatedAt" | "occurredAt" | "contactMasked"> & {
  occurredAt?: string;
  /** Telefone, e-mail ou código em claro: é mascarado antes de gravar. */
  contact?: string;
};

function masked(channel: ChannelEvent["channel"], contact: string): string {
  if (channel === "email") return maskEmail(contact);
  return channel === "voz" || isPhoneOrEmail(channel, contact) ? maskPhone(contact) : `id •••${contact.slice(-4)}`;
}

export async function logChannelEvent(input: ChannelEventInput): Promise<void> {
  const { contact, ...rest } = input;
  try {
    await create<ChannelEvent>(COLLECTIONS.channelEvents, {
      ...rest,
      contactMasked: contact ? masked(input.channel, contact) : undefined,
      occurredAt: input.occurredAt ?? nowIso(),
    });
  } catch (error) {
    console.error("[canais] falha ao gravar registro técnico", error);
  }
}
