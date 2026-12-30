/**
 * Portal do Contador — avisos (docs/portal-contador/03-especificacao.md, seção 7.5; decisão D-A5): cada tipo de aviso
 * exige a chave da tela que trata o assunto, o id é determinístico por evento e pessoa, e a tela de avisos é de todos.
 */
import { describe, expect, it } from "vitest";
import { NOTICE_REQUIRED_KEY, PARTNER_NOTICE_KIND_LABELS, noticeId } from "@/domain/partners/notices";
import { PARTNER_NOTICE_KINDS, PARTNER_ROLES } from "@/domain/partners/types";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import type { PermissionKey } from "@/domain/permissions";
import { resolvePartnerPermissions } from "@/server/auth/permissions";

const all = effectiveSubmodules(["escritorio", "carteira", "licencas", "comissoes"]);
const can = (role: (typeof PARTNER_ROLES)[number], key: string, submodules = all) => resolvePartnerPermissions({ role, submodules }).has(key as PermissionKey);

describe("quem recebe cada aviso", () => {
  it("todo tipo tem rótulo e exige a chave da tela do assunto", () => {
    for (const kind of PARTNER_NOTICE_KINDS) {
      expect(PARTNER_NOTICE_KIND_LABELS[kind], kind).toBeTruthy();
      expect(NOTICE_REQUIRED_KEY[kind], kind).toMatch(/^contador\.((licencas|clientes|comissoes|certificados|tarefas|app|financeiro|assistente\.uso|conversas\.ajustes)\.ver|financeiro\.pix|conversas\.atender)$/);
    }
  });

  it("financeiro do escritório: o responsável e o operador liberado; a troca da chave Pix, só o responsável", () => {
    const submodules = effectiveSubmodules(["meus-clientes", "financeiro-escritorio"]);
    const who = (key: string) => PARTNER_ROLES.flatMap((role) => ([undefined, ["financeiro"]] as const).flatMap((extras) => (resolvePartnerPermissions({ role, extras, submodules }).has(key as PermissionKey) ? [`${role}${extras ? "+" : ""}`] : [])));
    expect(who(NOTICE_REQUIRED_KEY.financeiro_do_dia)).toEqual(["responsavel", "responsavel+", "operador+"]);
    expect(who(NOTICE_REQUIRED_KEY.pix_alterado)).toEqual(["responsavel", "responsavel+"]);
  });

  it("conversas do WhatsApp: a que espera, quem atende; o número que caiu, só o responsável, que é quem religa", () => {
    const submodules = effectiveSubmodules(["meus-clientes", "documentos", "conversas"]);
    const who = (key: string) => PARTNER_ROLES.filter((role) => can(role, key, submodules));
    expect(who(NOTICE_REQUIRED_KEY.conversa_esperando)).toEqual(["responsavel", "operador"]);
    expect(who(NOTICE_REQUIRED_KEY.envio_parado)).toEqual(["responsavel", "operador"]);
    expect(who(NOTICE_REQUIRED_KEY.whatsapp_caiu)).toEqual(["responsavel"]);
  });

  it("perguntas do Assistente de IA: só o responsável, que é quem pode pedir mais", () => {
    const submodules = effectiveSubmodules(["assistente"]);
    expect(PARTNER_ROLES.filter((role) => resolvePartnerPermissions({ role, submodules }).has(NOTICE_REQUIRED_KEY.assistente_limite as PermissionKey))).toEqual(["responsavel"]);
  });

  it("licença e pedido: as três funções; comissão: responsável e operador (consulta não)", () => {
    for (const role of PARTNER_ROLES) {
      expect(can(role, NOTICE_REQUIRED_KEY.licenca_a_vencer), role).toBe(true);
      expect(can(role, NOTICE_REQUIRED_KEY.pedido_recusado), role).toBe(true);
      expect(can(role, NOTICE_REQUIRED_KEY.comissao_paga), role).toBe(role !== "consulta");
    }
  });

  it("submódulo desligado: ninguém recebe o aviso daquele assunto", () => {
    const base = effectiveSubmodules(["escritorio", "carteira"]);
    expect(can("responsavel", NOTICE_REQUIRED_KEY.comissao_liberada, base)).toBe(false);
    expect(can("responsavel", NOTICE_REQUIRED_KEY.licenca_a_vencer, base)).toBe(false);
  });

  it("a tela de avisos e o marcar como lido valem para todas as funções (estado pessoal, não grava dado do escritório)", () => {
    for (const role of PARTNER_ROLES) {
      expect(can(role, "contador.avisos.ver", effectiveSubmodules([])), role).toBe(true);
      expect(can(role, "contador.avisos.marcar-lido", effectiveSubmodules([])), role).toBe(true);
    }
  });
});

describe("id do aviso", () => {
  it("determinístico por evento e pessoa, só com caracteres seguros", () => {
    expect(noticeId("com_abc_comissao_paga", "pu_ana")).toBe("pnt_com_abc_comissao_paga__pu_ana");
    expect(noticeId("lic_of/1 x", "pu ana")).toBe("pnt_lic_of_1_x__pu_ana");
    expect(noticeId("e1", "pu_a")).not.toBe(noticeId("e1", "pu_b"));
  });
});
