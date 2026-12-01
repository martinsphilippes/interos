/**
 * Portal do Contador — regras puras da equipe e da ativação comercial (src/domain/partners/team.ts) e as permissões
 * da tela Equipe por função:
 * - P1: escritório ativo nunca fica sem responsável (ativo ou convidado); ativar exige responsável;
 * - P2: pelo portal, ninguém muda a própria função nem se desliga;
 * - submódulos: dependências explícitas, a base sempre ligada, chave desconhecida recusada;
 * - convite: sem segredo no link (só o caminho de /ativar-conta e do login), com o e-mail e a função;
 * - Equipe: só o responsável convida, muda a função e desliga; a consulta é recusada pela trava estrutural.
 */
import { describe, expect, it } from "vitest";
import { applyTeamChange, inviteMessage, normalizeEmail, normalizeSubmoduleSelection, sortTeam, TEAM_MESSAGES, teamViolations, type TeamMemberState } from "@/domain/partners/team";
import { effectiveSubmodules, PORTAL_SUBMODULE_KEYS } from "@/domain/partners/submodules";
import { resolvePartnerPermissions } from "@/server/auth/permissions";

const ana: TeamMemberState = { partnerUserId: "pu_ana", role: "responsavel", status: "ativo" };
const bruno: TeamMemberState = { partnerUserId: "pu_bruno", role: "operador", status: "ativo" };
const carla: TeamMemberState = { partnerUserId: "pu_carla", role: "consulta", status: "ativo" };

describe("P1 — escritório ativo com responsável", () => {
  it("rebaixar ou desligar o único responsável de escritório ativo é recusado", () => {
    const members = [ana, bruno, carla];
    expect(teamViolations({ officeStatus: "ativo", members, change: { kind: "funcao", partnerUserId: "pu_ana", role: "operador" } })).toEqual([TEAM_MESSAGES.lastResponsible]);
    expect(teamViolations({ officeStatus: "ativo", members, change: { kind: "desligar", partnerUserId: "pu_ana" } })).toEqual([TEAM_MESSAGES.lastResponsible]);
  });

  it("com outro responsável (inclusive só convidado) pode", () => {
    const invited: TeamMemberState = { partnerUserId: "pu_dani", role: "responsavel", status: "convidado" };
    expect(teamViolations({ officeStatus: "ativo", members: [ana, invited], change: { kind: "desligar", partnerUserId: "pu_ana" } })).toEqual([]);
    expect(teamViolations({ officeStatus: "ativo", members: [ana, { ...bruno, role: "responsavel" }], change: { kind: "funcao", partnerUserId: "pu_ana", role: "consulta" } })).toEqual([]);
  });

  it("responsável desligado ou suspenso não conta", () => {
    const gone: TeamMemberState = { partnerUserId: "pu_ex", role: "responsavel", status: "desligado" };
    expect(teamViolations({ officeStatus: "ativo", members: [ana, gone], change: { kind: "desligar", partnerUserId: "pu_ana" } })).toEqual([TEAM_MESSAGES.lastResponsible]);
  });

  it("em implantação, suspenso ou encerrado a equipe pode ficar sem responsável", () => {
    for (const officeStatus of ["implantacao", "suspenso", "encerrado"] as const) {
      expect(teamViolations({ officeStatus, members: [ana], change: { kind: "desligar", partnerUserId: "pu_ana" } }), officeStatus).toEqual([]);
    }
  });

  it("ativar o escritório exige responsável ativo ou convidado", () => {
    expect(teamViolations({ officeStatus: "implantacao", members: [bruno], change: { kind: "situacao", status: "ativo" } })).toEqual([TEAM_MESSAGES.activateWithoutResponsible]);
    expect(teamViolations({ officeStatus: "implantacao", members: [], change: { kind: "situacao", status: "ativo" } })).toEqual([TEAM_MESSAGES.activateWithoutResponsible]);
    expect(teamViolations({ officeStatus: "implantacao", members: [{ ...ana, status: "convidado" }], change: { kind: "situacao", status: "ativo" } })).toEqual([]);
    expect(teamViolations({ officeStatus: "ativo", members: [], change: { kind: "situacao", status: "suspenso" } })).toEqual([]);
  });

  it("estado resultante: convite entra como convidado; mudança de função e desligamento só na pessoa", () => {
    expect(applyTeamChange([bruno], { kind: "convidar", partnerUserId: "pu_ana", role: "responsavel" })).toEqual([bruno, { partnerUserId: "pu_ana", role: "responsavel", status: "convidado" }]);
    expect(applyTeamChange([ana, bruno], { kind: "funcao", partnerUserId: "pu_bruno", role: "consulta" })).toEqual([ana, { ...bruno, role: "consulta" }]);
    expect(applyTeamChange([ana, bruno], { kind: "desligar", partnerUserId: "pu_bruno" })).toEqual([ana, { ...bruno, status: "desligado" }]);
  });
});

describe("P2 — ninguém muda a própria função nem se desliga pelo portal", () => {
  it("o responsável agindo pelo portal sobre si mesmo é recusado, mesmo havendo outro responsável", () => {
    const members = [ana, { ...bruno, role: "responsavel" as const }];
    expect(teamViolations({ officeStatus: "ativo", members, change: { kind: "funcao", partnerUserId: "pu_ana", role: "operador" }, actorPartnerUserId: "pu_ana" })).toEqual([TEAM_MESSAGES.self]);
    expect(teamViolations({ officeStatus: "ativo", members, change: { kind: "desligar", partnerUserId: "pu_ana" }, actorPartnerUserId: "pu_ana" })).toEqual([TEAM_MESSAGES.self]);
  });

  it("sobre outra pessoa vale; a equipe Intercert (sem autor do portal) não cai em P2", () => {
    const members = [ana, bruno];
    expect(teamViolations({ officeStatus: "ativo", members, change: { kind: "funcao", partnerUserId: "pu_bruno", role: "consulta" }, actorPartnerUserId: "pu_ana" })).toEqual([]);
    expect(teamViolations({ officeStatus: "ativo", members: [ana, { ...bruno, role: "responsavel" }], change: { kind: "desligar", partnerUserId: "pu_ana" } })).toEqual([]);
  });
});

describe("submódulos contratados", () => {
  it("base sempre ligada; ordem do registro; dependência exigida", () => {
    expect(normalizeSubmoduleSelection([])).toEqual({ ok: true, submodules: ["escritorio"] });
    expect(normalizeSubmoduleSelection(["licencas", "carteira"])).toEqual({ ok: true, submodules: ["escritorio", "carteira", "licencas"] });
    const missing = normalizeSubmoduleSelection(["licencas"]);
    expect(missing.ok).toBe(false);
    expect(!missing.ok && missing.error).toMatch(/Licenças depende de Carteira de clientes/);
    expect(normalizeSubmoduleSelection(["inexistente"])).toEqual({ ok: false, error: "Submódulo desconhecido: inexistente" });
  });

  it("toda seleção aceita é estável para o resolvedor (effectiveSubmodules não derruba nada)", () => {
    const all = normalizeSubmoduleSelection([...PORTAL_SUBMODULE_KEYS]);
    expect(all.ok).toBe(true);
    if (all.ok) expect([...effectiveSubmodules(all.submodules)].sort()).toEqual([...all.submodules].sort());
  });
});

describe("convite", () => {
  const message = inviteMessage({ personName: "Maria Souza", email: "maria@escritorio.example", officeName: "Alfa Contabilidade", role: "operador", baseUrl: "https://interos.example/", invitedByName: "Ana (Alfa Contabilidade)" });

  it("leva o caminho de ativação e do login, o e-mail e a função — e nenhum segredo", () => {
    expect(message.subject).toContain("Alfa Contabilidade");
    expect(message.text).toContain("https://interos.example/ativar-conta");
    expect(message.text).toContain("https://interos.example/login");
    expect(message.text).toContain("maria@escritorio.example");
    expect(message.text).toContain("Operador");
    expect(message.text).toMatch(/^Olá, Maria\./);
    // Nenhum token, código ou parâmetro na URL.
    for (const url of message.text.match(/https?:\/\/\S+/g) ?? []) expect(url, url).toMatch(/^https:\/\/interos\.example\/(ativar-conta|login)\.?$/);
  });

  it("e-mail normalizado (minúsculas, sem espaços)", () => {
    expect(normalizeEmail("  Maria@Escritorio.EXAMPLE ")).toBe("maria@escritorio.example");
  });
});

describe("lista da equipe", () => {
  it("ativos primeiro, depois convidados; responsável antes; nome em ordem", () => {
    const rows = sortTeam([
      { name: "Zé", role: "operador" as const, status: "ativo" as const },
      { name: "Bia", role: "consulta" as const, status: "convidado" as const },
      { name: "Ana", role: "responsavel" as const, status: "ativo" as const },
      { name: "Caio", role: "operador" as const, status: "ativo" as const },
    ]);
    expect(rows.map((r) => r.name)).toEqual(["Ana", "Caio", "Zé", "Bia"]);
  });
});

describe("permissões da tela Equipe por função", () => {
  const all = effectiveSubmodules(["carteira"]);
  const of = (role: "responsavel" | "operador" | "consulta") => resolvePartnerPermissions({ role, submodules: all });

  it("todos veem a equipe e trocam de escritório", () => {
    for (const role of ["responsavel", "operador", "consulta"] as const) {
      expect(of(role).has("contador.equipe.ver"), role).toBe(true);
      expect(of(role).has("contador.visao-geral.trocar-escritorio"), role).toBe(true);
    }
  });

  it("só o responsável convida, muda a função e desliga; a consulta cai pela trava estrutural", () => {
    for (const key of ["contador.equipe.convidar", "contador.equipe.editar", "contador.equipe.desligar"] as const) {
      expect(of("responsavel").has(key), key).toBe(true);
      expect(of("operador").has(key), key).toBe(false);
      expect(of("operador").origin[key], key).toBe("padrao");
      expect(of("consulta").has(key), key).toBe(false);
      expect(of("consulta").origin[key], key).toBe("funcao");
    }
  });
});
