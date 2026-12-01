"use server";
/**
 * Server Action do acesso rápido da tela de login (modo demonstração). Sem requireUser: é chamada antes do login.
 */
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { PORTAL_HOME } from "@/domain/partners/redirects";
import { activateInvitedMemberships } from "../partners/offices";
import { resolveDemoPartner, resolveDemoUser } from "./demo";
import { createPartnerSession } from "./partner-session";
import { createSession } from "./session";

const demoSignInSchema = z.object({ userId: z.string().min(1).max(128) });

/** Entra como o usuário escolhido: grava o cookie de sessão (o cliente só navega em seguida). */
export async function demoSignInAction(input: unknown): Promise<ActionResult<{ uid: string }>> {
  const parsed = demoSignInSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Usuário inválido." };
  try {
    const user = await resolveDemoUser(parsed.data.userId);
    // Marca "demo": sem senha conferida. Esta sessão fica sem o ERP e sem gestão de logins/papéis/perfis (session-lock.ts).
    return { ok: true, data: await createSession(user.id, { via: "demo" }) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Não foi possível entrar." };
  }
}

const demoPartnerSchema = z.object({ partnerUserId: z.string().min(1).max(128) });

/**
 * Entra no Portal do Contador como a pessoa escolhida (só fora de produção): cookie do parceiro marcado "demo", no
 * escritório da próxima entrada. Em produção a função recusa (e o cookie "demo" de parceiro nunca valeria lá).
 */
export async function demoPartnerSignInAction(input: unknown): Promise<ActionResult<{ redirectTo: string }>> {
  const parsed = demoPartnerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pessoa inválida." };
  try {
    const { person, choices, choice } = await resolveDemoPartner(parsed.data.partnerUserId);
    await activateInvitedMemberships(person, choices);
    await createPartnerSession(person.id, choice.office.id, { via: "demo" });
    return { ok: true, data: { redirectTo: PORTAL_HOME } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Não foi possível entrar." };
  }
}
