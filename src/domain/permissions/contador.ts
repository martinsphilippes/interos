/**
 * Catálogo de acessos — módulo Portal do Contador (`contador.acessar`).
 *
 * Só o público parceiro enxerga este módulo: o resolvedor nega todo nó `contador.*` ao público interno e todo nó
 * interno ao parceiro (passo de público, src/server/auth/permissions.ts). As telas declaram o submódulo dono
 * (ativação comercial por escritório) e o item do menu do portal (`portalNav`). As regras usam só "all" e
 * `partnerRole` (funções fixas: responsável, operador, consulta); toda ação declara `mutation`.
 *
 * Páginas: `requirePortalScreen`. Server Actions: `requirePortalPermission`. Rotas de API: `requirePortalApiPermission`
 * (src/server/auth/partner-session.ts). Desenho em docs/portal-contador/03-especificacao.md.
 */
import type { ModuleDef } from "./types";

export const CONTADOR = {
  key: "contador",
  label: "Portal do Contador",
  // Público parceiro com vínculo ativo num escritório ativo (o resto é conferido pela sessão do parceiro).
  rule: "all",
  deactivatable: false,
  screens: [
    {
      key: "contador.visao-geral",
      module: "contador",
      label: "Visão geral",
      description:
        "Início do portal: o escritório ativo, a função da pessoa, os submódulos contratados e os resumos de cada um. Destino de todo acesso negado no portal (nunca negada a um vínculo ativo).",
      routes: ["/portal-contador"],
      submodule: "escritorio",
      portalNav: { group: "escritorio", order: 1, icon: "LayoutDashboard" },
      rule: "all",
      sections: [],
      actions: [],
      scope: null,
    },
    {
      key: "contador.perfil",
      module: "contador",
      label: "Perfil e segurança",
      description: "Dados da pessoa, escritório e função ativos, troca de senha (pelo e-mail do Supabase Auth) e saída.",
      routes: ["/portal-contador/perfil"],
      submodule: "escritorio",
      portalNav: { group: "configuracoes", order: 1, icon: "UserCog" },
      rule: "all",
      sections: [],
      actions: [],
      scope: null,
    },
  ],
} as const satisfies ModuleDef;
