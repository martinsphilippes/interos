/**
 * Portal do Contador — Carteira, fase consulta: a projeção que a tela recebe (src/server/accountant-portal/portfolio.ts).
 * - identificação mínima para todo vínculo ativo; cadastro (razão social, endereço, contatos) só com a categoria;
 * - nenhum campo interno da Intercert sai (valores, saúde, responsáveis, notas, etiquetas, origem, jornada…);
 * - busca por nome (sem acento) ou documento e filtro por categoria.
 */
import { describe, expect, it } from "vitest";
import type { Client } from "@/domain/types";
import type { PartnerClientLink } from "@/domain/partners/types";
import { filterPortfolio, toPortfolioDetail, toPortfolioRow, type PortfolioRow } from "@/server/accountant-portal/portfolio";

const client = {
  id: "client_x",
  organizationId: "intercert",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  legalName: "Padaria São João Ltda",
  tradeName: "Padaria São João",
  document: "11222333000181",
  segment: "varejo",
  status: "ativo",
  origin: "SEGREDO_ORIGEM",
  campaignId: "SEGREDO_CAMPANHA",
  leadId: "SEGREDO_LEAD",
  phone: "(88) 3500-0000",
  whatsapp: "(88) 99999-0000",
  email: "contato@padaria.example",
  website: "padaria.example",
  address: { street: "Rua A", number: "10", district: "Centro", city: "Juazeiro do Norte", state: "CE", zip: "63000-000", lat: -7.2, lng: -39.3 },
  ownerSalesId: "SEGREDO_VENDEDOR",
  ownerCsId: "SEGREDO_CS",
  ownerImplementationId: "SEGREDO_IMPL",
  mrr: 98765,
  healthScore: 13,
  healthLevel: "critico",
  tags: ["SEGREDO_TAG"],
  notes: "SEGREDO_NOTA",
  workflowInstanceId: "SEGREDO_WF",
  currentStage: "ativo",
  communicationOptOut: { email: true },
} as unknown as Client;

const link = (categories: PartnerClientLink["grants"][number]["category"][], status: PartnerClientLink["status"] = "ativo") => ({
  status,
  startedAt: "2026-11-01T12:00:00.000Z",
  grants: categories.map((category) => ({ category, authorizedBy: "Sócio, por e-mail", authorizedByKind: "intercert" as const, authorizedAt: "2026-11-01T12:00:00.000Z" })),
});

const INTERNAL = ["SEGREDO", "98765", "mrr", "health", "owner", "notes", "tags", "workflow", "currentStage", "communicationOptOut", "origin", "campaign", "lead", "lat", "lng", "segment"];

describe("projeção da carteira", () => {
  it("sem a categoria cadastro: só identificação (nome, documento, categorias, desde)", () => {
    const row = toPortfolioRow(link(["licencas"]), client);
    expect(row).toEqual({ id: "client_x", tradeName: "Padaria São João", document: "11222333000181", categories: ["licencas"], since: "2026-11-01T12:00:00.000Z" });
    const detail = toPortfolioDetail(link(["licencas"]), client, { name: "Maria", role: "Sócia", email: "maria@padaria.example", phone: "1" });
    expect(detail.registration).toBeUndefined();
    expect(JSON.stringify(detail)).not.toContain("maria@padaria.example");
  });

  it("com cadastro: cidade e UF na lista; na ficha, razão social, endereço, contatos e o contato principal", () => {
    expect(toPortfolioRow(link(["cadastro"]), client)).toMatchObject({ city: "Juazeiro do Norte", state: "CE" });
    const detail = toPortfolioDetail(link(["cadastro", "fiscal"]), client, { name: "Maria", role: "Sócia", email: "maria@padaria.example", phone: "(88) 9" });
    expect(detail.registration).toMatchObject({ legalName: "Padaria São João Ltda", email: "contato@padaria.example", address: { city: "Juazeiro do Norte", zip: "63000-000" }, primaryContact: { name: "Maria", role: "Sócia" } });
    expect(detail.grants.map((g) => g.category)).toEqual(["cadastro", "fiscal"]);
  });

  it("nenhum campo interno sai, com ou sem cadastro", () => {
    for (const categories of [["cadastro", "licencas", "fiscal", "financeiro", "folha", "certificados"], ["licencas"]] as const) {
      const text = JSON.stringify([toPortfolioRow(link([...categories]), client), toPortfolioDetail(link([...categories]), client, null)]);
      for (const word of INTERNAL) expect(text, `${categories.join(",")}: ${word}`).not.toContain(word);
    }
  });

  it("vínculo que não está ativo não libera o cadastro (defesa extra: a leitura já filtra)", () => {
    expect(toPortfolioDetail(link(["cadastro"], "suspenso"), client, null).registration).toBeUndefined();
  });
});

describe("busca e filtro", () => {
  const rows: PortfolioRow[] = [
    { id: "a", tradeName: "Padaria São João", document: "11222333000181", categories: ["cadastro", "licencas"], since: "x" },
    { id: "b", tradeName: "Mercadinho Bom Preço", document: "45678912000155", categories: ["licencas"], since: "x" },
    { id: "c", tradeName: "Clínica Vida", document: "12345678909", categories: ["cadastro"], since: "x" },
  ];
  it("nome sem acento e sem caixa; documento por dígitos (com máscara também)", () => {
    expect(filterPortfolio(rows, { q: "sao joao" }).map((r) => r.id)).toEqual(["a"]);
    expect(filterPortfolio(rows, { q: "CLÍNICA" }).map((r) => r.id)).toEqual(["c"]);
    expect(filterPortfolio(rows, { q: "45.678.912" }).map((r) => r.id)).toEqual(["b"]);
    expect(filterPortfolio(rows, { q: "" }).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
  it("categoria autorizada", () => {
    expect(filterPortfolio(rows, { category: "cadastro" }).map((r) => r.id)).toEqual(["a", "c"]);
    expect(filterPortfolio(rows, { category: "licencas", q: "mercad" }).map((r) => r.id)).toEqual(["b"]);
    expect(filterPortfolio(rows, { category: "folha" })).toEqual([]);
  });
});
