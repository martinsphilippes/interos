/**
 * Certificados digitais — regras puras (docs/portal-contador/03-especificacao.md, seção 7.6; decisão D1, segunda rodada):
 * titular pelo tipo do certificado (e-CPF, e-CNPJ ou ambos), preço com desconto, transições da fila, fim da validade,
 * as regras padrão de acesso da tela (tela nova, fora do oráculo T0) e a venda paga fora das filas do Financeiro.
 */
import { describe, expect, it } from "vitest";
import type { DepartmentKey, RoleKey } from "@/domain/constants";
import type { PermissionKey } from "@/domain/permissions";
import { resolvePermissions } from "@/server/auth/permissions";
import { inContractQueueGroup } from "@/server/finance/schemas";
import {
  CERTIFICATE_HOLDER_LABELS,
  CERTIFICATE_HOLDER_TYPES,
  CERTIFICATE_MEDIA,
  CERTIFICATE_MEDIA_LABELS,
  CERTIFICATE_OPEN_STATUSES,
  CERTIFICATE_ORDER_STATUSES,
  CERTIFICATE_ORDER_STATUS_LABELS,
  canTransition,
  certificatePrice,
  holderKind,
  holderMatches,
  validityEnd,
} from "@/domain/certificates";

const CPF = "529.982.247-25";
const CNPJ = "11.222.333/0001-81";

describe("titular", () => {
  it("o tipo do documento sai dos dígitos (com ou sem máscara)", () => {
    expect(holderKind(CPF)).toBe("cpf");
    expect(holderKind(CNPJ)).toBe("cnpj");
    expect(holderKind("123")).toBeNull();
    expect(holderKind("")).toBeNull();
  });

  it("e-CPF só pessoa, e-CNPJ só empresa; 'ambos' aceita os dois; documento incompleto nunca serve", () => {
    expect(holderMatches("cpf", CPF)).toBe(true);
    expect(holderMatches("cpf", CNPJ)).toBe(false);
    expect(holderMatches("cnpj", CNPJ)).toBe(true);
    expect(holderMatches("cnpj", CPF)).toBe(false);
    expect(holderMatches("ambos", CPF)).toBe(true);
    expect(holderMatches("ambos", CNPJ)).toBe(true);
    expect(holderMatches("ambos", "1234567")).toBe(false);
  });
});

describe("preço", () => {
  it("aplica o desconto em centavos", () => {
    expect(certificatePrice(189.9, 0)).toBe(189.9);
    expect(certificatePrice(189.9, 10)).toBe(170.91);
    expect(certificatePrice(200, 12.5)).toBe(175);
    expect(certificatePrice(99.99, 3)).toBe(96.99);
  });
});

describe("fila", () => {
  it("o caminho normal: aguardando pagamento → pago → agendado → emitido", () => {
    expect(canTransition("aguardando_pagamento", "pago")).toBe(true);
    expect(canTransition("pago", "agendado")).toBe(true);
    expect(canTransition("agendado", "emitido")).toBe(true);
    expect(canTransition("pago", "emitido")).toBe(true);
  });

  it("reagendar vale; estorno devolve pago e agendado a aguardando pagamento", () => {
    expect(canTransition("agendado", "agendado")).toBe(true);
    expect(canTransition("pago", "aguardando_pagamento")).toBe(true);
    expect(canTransition("agendado", "aguardando_pagamento")).toBe(true);
  });

  it("sem pular o pagamento e sem sair de emitido ou cancelado", () => {
    expect(canTransition("aguardando_pagamento", "agendado")).toBe(false);
    expect(canTransition("aguardando_pagamento", "emitido")).toBe(false);
    expect(canTransition("aguardando_pagamento", "aguardando_pagamento")).toBe(false);
    for (const to of CERTIFICATE_ORDER_STATUSES) {
      expect(canTransition("emitido", to), `emitido → ${to}`).toBe(false);
      expect(canTransition("cancelado", to), `cancelado → ${to}`).toBe(false);
    }
  });

  it("cancelar só antes da emissão (as situações em andamento)", () => {
    for (const from of CERTIFICATE_ORDER_STATUSES) {
      expect(canTransition(from, "cancelado"), from).toBe(CERTIFICATE_OPEN_STATUSES.includes(from));
    }
  });
});

describe("validade", () => {
  it("emissão + meses, no mesmo dia", () => {
    expect(validityEnd("2026-12-01", 12)).toBe("2027-12-01");
    expect(validityEnd("2026-03-15", 36)).toBe("2029-03-15");
    expect(validityEnd("2026-11-30", 1)).toBe("2026-12-30");
  });

  it("dia que não existe no mês de chegada vira o último dia do mês", () => {
    expect(validityEnd("2026-01-31", 1)).toBe("2026-02-28");
    expect(validityEnd("2027-02-28", 12)).toBe("2028-02-28");
    expect(validityEnd("2028-02-29", 12)).toBe("2029-02-28");
    expect(validityEnd("2026-08-31", 18)).toBe("2028-02-29");
  });

  it("aceita data com hora (usa só o dia)", () => {
    expect(validityEnd("2026-12-01T15:00:00.000Z", 12)).toBe("2027-12-01");
  });
});

describe("rótulos", () => {
  it("toda situação, mídia e tipo de titular tem rótulo", () => {
    for (const s of CERTIFICATE_ORDER_STATUSES) expect(CERTIFICATE_ORDER_STATUS_LABELS[s], s).toBeTruthy();
    for (const m of CERTIFICATE_MEDIA) expect(CERTIFICATE_MEDIA_LABELS[m], m).toBeTruthy();
    for (const h of CERTIFICATE_HOLDER_TYPES) expect(CERTIFICATE_HOLDER_LABELS[h], h).toBeTruthy();
  });
});

describe("acesso padrão (Operação › Certificados) [PROPOSTA, ajustável em Administração › Acessos]", () => {
  const can = (role: RoleKey, departmentId: DepartmentKey, key: string) => resolvePermissions({ role, departmentId }).has(key as PermissionKey);
  const screen = "operacao.certificados.ver";

  it("veem a tela: gestores, diretoria, administrador e quem é de Vendas, Financeiro, Administrativo, Implantação ou Suporte", () => {
    for (const d of ["vendas", "financeiro", "administrativo", "implantacao", "suporte"] as const) expect(can("colaborador", d, screen), d).toBe(true);
    for (const d of ["marketing", "cs"] as const) expect(can("colaborador", d, screen), d).toBe(false);
    expect(can("gestor", "marketing", screen)).toBe(true);
    expect(can("admin", "cs", screen)).toBe(true);
    expect(can("diretoria", "diretoria", screen)).toBe(true);
  });

  it("vende: Vendas (e gestores); agenda e emite: Administrativo (e gestores)", () => {
    expect(can("vendas", "vendas", "operacao.certificados.vender")).toBe(true);
    expect(can("colaborador", "administrativo", "operacao.certificados.vender")).toBe(false);
    expect(can("colaborador", "financeiro", "operacao.certificados.vender")).toBe(false);
    for (const key of ["operacao.certificados.agendar", "operacao.certificados.emitir"]) {
      expect(can("colaborador", "administrativo", key), key).toBe(true);
      expect(can("vendas", "vendas", key), key).toBe(false);
      expect(can("suporte", "suporte", key), key).toBe(false);
      expect(can("gestor", "vendas", key), key).toBe(true);
    }
  });

  it("cancela: administrador, diretoria e os gestores do Administrativo e de Vendas", () => {
    const key = "operacao.certificados.cancelar";
    expect(can("admin", "diretoria", key)).toBe(true);
    expect(can("diretoria", "diretoria", key)).toBe(true);
    expect(can("gestor", "administrativo", key)).toBe(true);
    expect(can("gestor", "vendas", key)).toBe(true);
    expect(can("gestor", "suporte", key)).toBe(false);
    expect(can("colaborador", "administrativo", key)).toBe(false);
    expect(can("vendas", "vendas", key)).toBe(false);
  });
});

describe("Financeiro: a venda simples paga terminou", () => {
  it("sai das filas de trabalho de contratos (pagamento e abertos), mas o contrato comum pago continua nelas", () => {
    expect(inContractQueueGroup({ status: "pago", saleMode: "venda_simples" }, "pagamento")).toBe(false);
    expect(inContractQueueGroup({ status: "pago", saleMode: "venda_simples" }, "abertos")).toBe(false);
    expect(inContractQueueGroup({ status: "pago" }, "pagamento")).toBe(true);
    expect(inContractQueueGroup({ status: "pago" }, "abertos")).toBe(true);
    // Antes do pagamento, a venda simples fica na fila como qualquer contrato.
    expect(inContractQueueGroup({ status: "aguardando_pagamento", saleMode: "venda_simples" }, "pagamento")).toBe(true);
    expect(inContractQueueGroup({ status: "cancelado", saleMode: "venda_simples" }, "abertos")).toBe(false);
  });
});
