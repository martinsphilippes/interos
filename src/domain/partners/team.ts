/**
 * Portal do Contador — regras puras da equipe do escritório e da ativação comercial (docs/portal-contador/
 * 03-especificacao.md, seções 3 e 6.4). Avaliadas no ESTADO RESULTANTE da mudança, antes de gravar:
 *
 * - P1: todo escritório ativo tem ao menos um responsável em vínculo ativo ou convidado (o convidado conta: ele só
 *   consegue entrar com o escritório ativo, e a primeira entrada o ativa);
 * - P2: ninguém muda a própria função nem desliga o próprio vínculo (vale para quem age pelo portal).
 *
 * Também: a seleção de submódulos (dependências explícitas, a base sempre ligada), o texto do convite (sem segredo
 * no link: a pessoa define a senha pelo e-mail do Supabase em /ativar-conta) e a normalização de e-mail.
 */
import { BASE_SUBMODULE, PORTAL_SUBMODULE_KEYS, SUBMODULE_BY_KEY, isPortalSubmoduleKey, type PortalSubmoduleKey } from "./submodules";
import { PARTNER_ROLES, PARTNER_ROLE_LABELS, type PartnerExtra, type PartnerMembershipStatus, type PartnerOfficeStatus, type PartnerRole } from "./types";

/** Vínculos que contam como equipe do escritório (dão ou darão acesso). */
export const TEAM_STATUSES: readonly PartnerMembershipStatus[] = ["ativo", "convidado"];

export interface TeamMemberState {
  partnerUserId: string;
  role: PartnerRole;
  status: PartnerMembershipStatus;
}

export type TeamChange =
  | { kind: "convidar"; partnerUserId: string; role: PartnerRole }
  | { kind: "funcao"; partnerUserId: string; role: PartnerRole }
  | { kind: "desligar"; partnerUserId: string }
  | { kind: "situacao"; status: PartnerOfficeStatus };

export const TEAM_MESSAGES = {
  lastResponsible: "O escritório precisa de ao menos um responsável ativo ou convidado. Convide ou promova outra pessoa antes.",
  activateWithoutResponsible: "Para ativar o escritório, convide antes ao menos um responsável.",
  self: "Você não pode mudar a própria função nem se desligar. Peça a outro responsável do escritório ou à Intercert.",
} as const;

/** Estado da equipe depois da mudança (puro). */
export function applyTeamChange(members: readonly TeamMemberState[], change: TeamChange): TeamMemberState[] {
  if (change.kind === "situacao") return [...members];
  if (change.kind === "convidar") {
    const rest = members.filter((m) => m.partnerUserId !== change.partnerUserId);
    return [...rest, { partnerUserId: change.partnerUserId, role: change.role, status: "convidado" }];
  }
  return members.map((m) => {
    if (m.partnerUserId !== change.partnerUserId) return m;
    return change.kind === "funcao" ? { ...m, role: change.role } : { ...m, status: "desligado" };
  });
}

/** Violações de P1/P2 no estado resultante; vazio = pode gravar. `actorPartnerUserId` só quando age pelo portal. */
export function teamViolations(input: { officeStatus: PartnerOfficeStatus; members: readonly TeamMemberState[]; change: TeamChange; actorPartnerUserId?: string }): string[] {
  const { change } = input;
  const out: string[] = [];
  if (input.actorPartnerUserId && (change.kind === "funcao" || change.kind === "desligar") && change.partnerUserId === input.actorPartnerUserId) {
    out.push(TEAM_MESSAGES.self);
  }
  const statusAfter = change.kind === "situacao" ? change.status : input.officeStatus;
  if (statusAfter === "ativo") {
    const after = applyTeamChange(input.members, change);
    const hasResponsible = after.some((m) => m.role === "responsavel" && TEAM_STATUSES.includes(m.status));
    if (!hasResponsible) out.push(change.kind === "situacao" ? TEAM_MESSAGES.activateWithoutResponsible : TEAM_MESSAGES.lastResponsible);
  }
  return out;
}

/** Seleção de submódulos para gravar: conhecidos, com a base, e cada um com as dependências ligadas. */
export function normalizeSubmoduleSelection(keys: readonly string[]): { ok: true; submodules: PortalSubmoduleKey[] } | { ok: false; error: string } {
  const unknown = keys.filter((k) => !isPortalSubmoduleKey(k));
  if (unknown.length) return { ok: false, error: `Submódulo desconhecido: ${unknown.join(", ")}` };
  const on = new Set<PortalSubmoduleKey>(keys as PortalSubmoduleKey[]);
  on.add(BASE_SUBMODULE);
  for (const key of on) {
    const def = SUBMODULE_BY_KEY.get(key)!;
    const missing = def.dependsOn.filter((d) => !on.has(d));
    if (missing.length) return { ok: false, error: `${def.label} depende de ${missing.map((d) => SUBMODULE_BY_KEY.get(d)!.label).join(" e ")}: ligue também.` };
  }
  return { ok: true, submodules: PORTAL_SUBMODULE_KEYS.filter((k) => on.has(k)) };
}

/** E-mail como é guardado e comparado (minúsculas, sem espaços nas pontas). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Mensagem do convite. Sem link com segredo: a pessoa abre /ativar-conta, informa o e-mail e recebe do Supabase o link
 * para definir a senha; a primeira entrada ativa o vínculo.
 */
export function inviteMessage(input: { personName: string; email: string; officeName: string; role: PartnerRole; baseUrl: string; invitedByName: string }): { subject: string; text: string } {
  const base = input.baseUrl.replace(/\/$/, "");
  const first = input.personName.trim().split(/\s+/)[0] || input.personName;
  return {
    subject: `Convite para o Portal do Contador — ${input.officeName}`,
    text: [
      `Olá, ${first}.`,
      "",
      `${input.invitedByName} convidou você para o Portal do Contador da Intercert, no escritório ${input.officeName}, com a função ${PARTNER_ROLE_LABELS[input.role]}.`,
      "",
      `Para criar sua senha, acesse ${base}/ativar-conta e informe este e-mail (${input.email}). Você vai receber um link para definir a senha.`,
      `Depois, entre por ${base}/login.`,
      "",
      "Se você não esperava este convite, ignore esta mensagem.",
    ].join("\n"),
  };
}

/** Linha da equipe como as telas (portal e administração) a mostram. */
export interface TeamMemberView {
  partnerUserId: string;
  name: string;
  email: string;
  role: PartnerRole;
  /** O que o responsável liberou além da função. */
  extras?: PartnerExtra[];
  status: PartnerMembershipStatus;
  invitedAt: string;
  activatedAt?: string;
  lastLoginAt?: string;
}

const STATUS_ORDER: Record<PartnerMembershipStatus, number> = { ativo: 0, convidado: 1, suspenso: 2, desligado: 3 };

/** Ordem da lista: situação (ativos primeiro), função (responsável primeiro) e nome. */
export function sortTeam<T extends Pick<TeamMemberView, "status" | "role" | "name">>(rows: T[]): T[] {
  return rows.sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || PARTNER_ROLES.indexOf(a.role) - PARTNER_ROLES.indexOf(b.role) || a.name.localeCompare(b.name, "pt-BR"),
  );
}
