/**
 * Portal do Contador — regras puras do vínculo e da correção (src/domain/partners/links.ts):
 * - D3: fiscal, financeiro e folha só valem com a autorização do próprio cliente; a registrada pela Intercert não conta;
 * - vínculo que não está ativo não vale para categoria nenhuma;
 * - correção de cadastro: só o que muda (endereço campo a campo), nunca campo vazio apagando dado.
 */
import { describe, expect, it } from "vitest";
import { correctionDiff, hasCorrection, linkAllows } from "@/domain/partners/links";
import { CLIENT_CONSENT_CATEGORIES, PARTNER_LINK_CATEGORIES, requiresClientConsent, type PartnerLinkCategory } from "@/domain/partners/types";

const grant = (category: PartnerLinkCategory, kind: "cliente" | "intercert") => ({ category, authorizedBy: "x", authorizedByKind: kind, authorizedAt: "2026-12-01T00:00:00.000Z" });

describe("vínculo × categoria (regra 3 e D3)", () => {
  it("fiscal, financeiro e folha exigem o aceite do cliente; cadastro, licenças e certificados não", () => {
    expect([...CLIENT_CONSENT_CATEGORIES].sort()).toEqual(["financeiro", "fiscal", "folha"]);
    for (const c of PARTNER_LINK_CATEGORIES) expect(requiresClientConsent(c), c).toBe(["fiscal", "financeiro", "folha"].includes(c));
  });

  it("concessão da Intercert vale só para as categorias sem aceite; a do cliente vale para todas", () => {
    for (const c of PARTNER_LINK_CATEGORIES) {
      expect(linkAllows({ status: "ativo", grants: [grant(c, "intercert")] }, c), `${c} pela Intercert`).toBe(!requiresClientConsent(c));
      expect(linkAllows({ status: "ativo", grants: [grant(c, "cliente")] }, c), `${c} pelo cliente`).toBe(true);
    }
  });

  it("vínculo pendente, suspenso ou encerrado não vale; categoria não concedida não vale", () => {
    for (const status of ["pendente", "suspenso", "encerrado"] as const) expect(linkAllows({ status, grants: [grant("cadastro", "intercert")] }, "cadastro"), status).toBe(false);
    expect(linkAllows({ status: "ativo", grants: [grant("cadastro", "intercert")] }, "licencas")).toBe(false);
    expect(linkAllows({ status: "ativo", grants: [] }, "cadastro")).toBe(false);
  });
});

describe("correção de cadastro: só o que muda", () => {
  const current = { tradeName: "Padaria Sol", legalName: "Sol Ltda", phone: "8899990000", whatsapp: undefined, email: "a@sol.example", website: undefined, address: { street: "Rua A", number: "10", city: "Crato", state: "CE" } };

  it("campos iguais, vazios ou só com espaços não entram; o endereço vai campo a campo", () => {
    const diff = correctionDiff(current, { tradeName: "Padaria Sol", legalName: "  ", phone: "8899991111", email: "", address: { street: "Rua A", number: "12", city: "Crato", zip: "63100-000" } });
    expect(diff).toEqual({ phone: "8899991111", address: { number: "12", zip: "63100-000" } });
    expect(hasCorrection(diff)).toBe(true);
  });

  it("nada a mudar = correção vazia", () => {
    const diff = correctionDiff(current, { tradeName: "Padaria Sol ", address: { city: "Crato" } });
    expect(diff).toEqual({});
    expect(hasCorrection(diff)).toBe(false);
  });
});
