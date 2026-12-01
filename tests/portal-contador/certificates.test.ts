/**
 * Portal do Contador — Certificados (docs/portal-contador/03-especificacao.md, seção 7.7): quem vê e quem vende (função e
 * submódulo), a situação do certificado para quem acompanha a validade e as formas de pagamento da venda pelo portal.
 */
import { describe, expect, it } from "vitest";
import { CERTIFICATE_SITUATIONS, CERTIFICATE_SITUATION_LABELS, PORTAL_SALE_PAYMENT_METHODS, addDaysKey, certificateSituation, isCertificateSituation } from "@/domain/certificates";
import { effectiveSubmodules, SUBMODULE_BY_KEY } from "@/domain/partners/submodules";
import { CERTIFICATE_REMINDER_DAYS, NOTICE_REQUIRED_KEY, certificateReminderMark } from "@/domain/partners/notices";
import { PARTNER_LINK_ORIGIN_LABELS, PARTNER_ROLES } from "@/domain/partners/types";
import type { PermissionKey } from "@/domain/permissions";
import { resolvePartnerPermissions } from "@/server/auth/permissions";

const withCerts = effectiveSubmodules(["escritorio", "carteira", "certificados"]);
const without = effectiveSubmodules(["escritorio", "carteira", "licencas"]);
const can = (role: (typeof PARTNER_ROLES)[number], key: string, submodules = withCerts) => resolvePartnerPermissions({ role, submodules }).has(key as PermissionKey);

describe("acesso", () => {
  it("o submódulo está disponível e depende da Carteira", () => {
    expect(SUBMODULE_BY_KEY.get("certificados")).toMatchObject({ stage: "disponivel", dependsOn: ["carteira"] });
  });

  it("veem: as três funções, com o submódulo ligado; sem o submódulo, ninguém", () => {
    for (const role of PARTNER_ROLES) {
      expect(can(role, "contador.certificados.ver"), role).toBe(true);
      expect(can(role, "contador.certificados.ver", without), role).toBe(false);
    }
  });

  it("vendem: responsável e operador; consulta só vê", () => {
    expect(can("responsavel", "contador.certificados.vender")).toBe(true);
    expect(can("operador", "contador.certificados.vender")).toBe(true);
    expect(can("consulta", "contador.certificados.vender")).toBe(false);
    expect(can("responsavel", "contador.certificados.vender", without)).toBe(false);
  });
});

describe("situação do certificado", () => {
  const today = "2026-12-01";
  const emitted = (validUntil?: string) => ({ status: "emitido" as const, validUntil });

  it("até a emissão, em andamento; cancelado é cancelado", () => {
    for (const status of ["aguardando_pagamento", "pago", "agendado"] as const) expect(certificateSituation({ status }, today), status).toBe("em_andamento");
    expect(certificateSituation({ status: "cancelado", validUntil: "2027-01-01" }, today)).toBe("cancelado");
  });

  it("emitido: válido, vence em breve (até 30 dias, inclusive hoje) ou vencido", () => {
    expect(certificateSituation(emitted("2027-06-01"), today)).toBe("valido");
    expect(certificateSituation(emitted("2026-12-31"), today)).toBe("a_vencer");
    expect(certificateSituation(emitted("2027-01-01"), today)).toBe("valido");
    expect(certificateSituation(emitted(today), today)).toBe("a_vencer");
    expect(certificateSituation(emitted("2026-11-30"), today)).toBe("vencido");
    expect(certificateSituation(emitted(undefined), today)).toBe("valido");
    expect(certificateSituation(emitted("2026-12-11"), today, 7)).toBe("valido");
  });

  it("soma de dias sobre o dia (virada de mês e de ano)", () => {
    expect(addDaysKey("2026-12-01", 30)).toBe("2026-12-31");
    expect(addDaysKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysKey("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDaysKey("2026-12-01T23:59:00.000Z", 0)).toBe("2026-12-01");
  });

  it("toda situação tem rótulo e o filtro da URL só aceita situações", () => {
    for (const s of CERTIFICATE_SITUATIONS) expect(CERTIFICATE_SITUATION_LABELS[s], s).toBeTruthy();
    expect(isCertificateSituation("a_vencer")).toBe(true);
    expect(isCertificateSituation("aguardando_pagamento")).toBe(false);
    expect(isCertificateSituation(undefined)).toBe(false);
  });
});

describe("venda pelo portal", () => {
  it("boleto ou PIX; o vínculo criado pela venda tem origem própria", () => {
    expect([...PORTAL_SALE_PAYMENT_METHODS]).toEqual(["boleto", "pix"]);
    expect(PARTNER_LINK_ORIGIN_LABELS.venda_portal).toBe("Venda pelo portal");
  });
});

describe("avisos de certificado (seção 7.8)", () => {
  it("vão para quem vê a tela Certificados: as três funções com o submódulo; sem o submódulo, ninguém", () => {
    for (const kind of ["certificado_emitido", "certificado_cancelado", "certificado_a_vencer"] as const) {
      expect(NOTICE_REQUIRED_KEY[kind], kind).toBe("contador.certificados.ver");
      for (const role of PARTNER_ROLES) {
        expect(can(role, NOTICE_REQUIRED_KEY[kind]), `${kind} ${role}`).toBe(true);
        expect(can(role, NOTICE_REQUIRED_KEY[kind], without), `${kind} ${role} sem submódulo`).toBe(false);
      }
    }
  });

  it("marcos de 30, 15 e 7 dias pela faixa (o dia perdido avisa no seguinte); fora de 0 a 30 dias, nada", () => {
    expect([...CERTIFICATE_REMINDER_DAYS]).toEqual([30, 15, 7]);
    expect([30, 16, 15, 8, 7, 1, 0].map(certificateReminderMark)).toEqual([30, 30, 15, 15, 7, 7, 7]);
    expect(certificateReminderMark(31)).toBeNull();
    expect(certificateReminderMark(-1)).toBeNull();
    expect(certificateReminderMark(Number.NaN)).toBeNull();
  });
});
