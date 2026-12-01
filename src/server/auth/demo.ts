import "server-only";
import { getById, list } from "../db";
import { COLLECTIONS, type User } from "@/domain/types";
import { ROLE_KEYS, type DepartmentKey, type RoleKey } from "@/domain/constants";
import { PARTNER_ROLE_LABELS, type PartnerUser } from "@/domain/partners/types";
import { isDemoMode } from "@/lib/demo-mode";
import { loginOfficesOf, pickOffice, type PartnerOfficeChoice } from "../partners/offices";

/*
 * Acesso rápido da fase de testes: cards com os usuários na tela de login que entram com um clique.
 * Ligado por NEXT_PUBLIC_DEMO_MODE=true (Vercel: Production e Preview) — ver `isDemoMode` em src/lib/demo-mode.ts.
 * Com a flag desligada, a lista vem vazia e a emissão de token recusa, então desligar a variável e publicar
 * remove o recurso por completo. A sessão é criada direto no servidor (cookie do INTEROS), sem senha.
 */

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  role: RoleKey;
  departmentId: DepartmentKey;
  jobTitle?: string;
}

/** Usuários ativos da organização, da diretoria para a operação (ordem de ROLE_KEYS) e por nome. */
export async function listDemoUsers(): Promise<DemoUser[]> {
  if (!isDemoMode()) return [];
  const users = await list<User>(COLLECTIONS.users, { where: [["active", "==", true]] });
  const rank = (role: RoleKey) => ROLE_KEYS.indexOf(role);
  return users
    .sort((a, b) => rank(a.role) - rank(b.role) || a.name.localeCompare(b.name, "pt-BR"))
    .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, departmentId: u.departmentId, jobTitle: u.jobTitle }));
}

/** Usuário escolhido no acesso rápido, já validado (só em modo demonstração); o chamador cria a sessão. */
export async function resolveDemoUser(userId: string): Promise<User> {
  if (!isDemoMode()) throw new Error("Acesso rápido desativado neste ambiente.");
  const user = await getById<User>(COLLECTIONS.users, userId);
  if (!user || user.active !== true) throw new Error("Usuário não encontrado ou desativado.");
  return user;
}

// ---------------------------------------------------------------------------
// Portal do Contador (só fora de produção)
// ---------------------------------------------------------------------------

/** Pessoa do portal no acesso rápido (cards à parte, "Portal do Contador"). */
export interface DemoPartner {
  id: string;
  name: string;
  email: string;
  officeName: string;
  roleLabel: string;
}

/**
 * Acesso rápido do Portal do Contador: além da flag de demonstração, NUNCA em produção (NODE_ENV): a sessão de parceiro
 * em produção só vale com login verificado (partner-session-token.ts), então o card nem aparece lá.
 */
export function partnerQuickAccessEnabled(): boolean {
  return isDemoMode() && process.env.NODE_ENV !== "production";
}

/** Pessoas do portal ativas com algum escritório para entrar (o escritório da próxima entrada e a função nele). */
export async function listDemoPartners(): Promise<DemoPartner[]> {
  if (!partnerQuickAccessEnabled()) return [];
  const people = await list<PartnerUser>(COLLECTIONS.partnerUsers, { where: [["active", "==", true]] });
  const out: DemoPartner[] = [];
  for (const person of people.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
    const choice = pickOffice(await loginOfficesOf(person.id), person.lastOfficeId);
    if (choice) out.push({ id: person.id, name: person.name, email: person.email, officeName: choice.office.name, roleLabel: PARTNER_ROLE_LABELS[choice.membership.role] });
  }
  return out;
}

/** Pessoa do portal escolhida no acesso rápido, com os escritórios dela (o chamador cria a sessão). */
export async function resolveDemoPartner(partnerUserId: string): Promise<{ person: PartnerUser; choices: PartnerOfficeChoice[]; choice: PartnerOfficeChoice }> {
  if (!partnerQuickAccessEnabled()) throw new Error("Acesso rápido do Portal do Contador desativado neste ambiente.");
  const person = await getById<PartnerUser>(COLLECTIONS.partnerUsers, partnerUserId);
  if (!person || person.active !== true) throw new Error("Pessoa não encontrada ou desativada.");
  const choices = await loginOfficesOf(person.id);
  const choice = pickOffice(choices, person.lastOfficeId);
  if (!choice) throw new Error("Esta pessoa não tem escritório ativo no Portal do Contador.");
  return { person, choices, choice };
}
