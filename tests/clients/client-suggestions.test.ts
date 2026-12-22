/**
 * Sugestões de dados do cliente (src/domain/client-suggestions.ts): o contrato não pede de novo o que já foi informado
 * em outra tela. Caso real que motivou: cliente cadastrado só com nome e CNPJ, empresa criada no ERP com o
 * administrador (nome + e-mail), depois o contrato pedia o contato que assina e o e-mail de faturamento do zero.
 */
import { describe, expect, it } from "vitest";
import { addressComplete, buildClientSuggestions, parseBrasilApiCnpj, toAddress } from "@/domain/client-suggestions";

const ERP = { administrador: { nome: "Philippe Silva Martins", email: "Grupoquantso@gmail.com", telefone: "71991485421" }, empresa: { email: null, telefone: null, endereco: null } };

describe("buildClientSuggestions", () => {
  it("cliente só com nome e CNPJ + empresa criada no ERP: sugere o contato e o e-mail do administrador", () => {
    const s = buildClientSuggestions({ client: { address: {} }, contacts: [], signers: [], erp: ERP });
    expect(s.contact?.value).toEqual({ name: "Philippe Silva Martins", email: "grupoquantso@gmail.com", phone: "71991485421" });
    expect(s.contact?.source).toContain("ERP");
    expect(s.billingEmail).toEqual({ value: "grupoquantso@gmail.com", source: "administrador do ERP (Philippe Silva Martins)" });
    expect(s.address).toBeUndefined();
  });

  it("e-mail de faturamento: empresa do ERP > contato principal > signatário > administrador do ERP", () => {
    const base = { client: { address: {} }, erp: ERP };
    expect(buildClientSuggestions({ ...base, contacts: [], signers: [{ name: "Ana", email: "ana@cli.com" }] }).billingEmail?.value).toBe("ana@cli.com");
    expect(buildClientSuggestions({ ...base, contacts: [{ name: "Bia", email: "bia@cli.com", isPrimary: true }], signers: [{ name: "Ana", email: "ana@cli.com" }] }).billingEmail?.value).toBe("bia@cli.com");
    expect(buildClientSuggestions({ ...base, erp: { ...ERP, empresa: { email: "fin@cli.com" } }, contacts: [{ name: "Bia", email: "bia@cli.com" }], signers: [] }).billingEmail?.value).toBe("fin@cli.com");
  });

  it("não sugere o que o cadastro já tem; contato só quando não há nenhum", () => {
    const s = buildClientSuggestions({ client: { email: "x@cli.com", address: { street: "Rua A", city: "Salvador", state: "BA", zip: "40000000" } }, contacts: [{ name: "Bia", email: "bia@cli.com" }], signers: [], erp: ERP });
    expect(s).toEqual({});
  });

  it("endereço digitado na criação da empresa no ERP vira sugestão", () => {
    const s = buildClientSuggestions({ client: { address: {} }, contacts: [], signers: [], erp: { ...ERP, empresa: { endereco: { logradouro: "Rua Jardim Federação", numero: "439", bairro: "Federação", municipio: "Salvador", uf: "ba", cep: "40231-060" } } } });
    expect(s.address?.value).toEqual({ street: "Rua Jardim Federação", number: "439", district: "Federação", city: "Salvador", state: "BA", zip: "40231060" });
  });

  it("sem ERP, usa o e-mail e telefone do cadastro para o contato (nome fica para a pessoa)", () => {
    const s = buildClientSuggestions({ client: { email: "cli@cli.com", phone: "7130001000", address: {} }, contacts: [], signers: [], erp: null });
    expect(s.contact?.value).toEqual({ name: "", email: "cli@cli.com", phone: "7130001000" });
  });

  it("ignora e-mail inválido", () => {
    const s = buildClientSuggestions({ client: { address: {} }, contacts: [{ name: "X", email: "sem-arroba" }], signers: [], erp: null });
    expect(s.billingEmail).toBeUndefined();
  });
});

describe("endereços", () => {
  it("toAddress limpa vazios, padroniza UF e CEP", () => {
    expect(toAddress({ logradouro: " ", numero: "10", uf: "ce", cep: "60.000-000" })).toEqual({ number: "10", state: "CE", zip: "60000000" });
    expect(toAddress({ cep: "123" })).toBeUndefined();
    expect(toAddress(null)).toBeUndefined();
  });
  it("addressComplete exige logradouro, cidade, UF e CEP", () => {
    expect(addressComplete({ street: "A", city: "B", state: "C", zip: "1" })).toBe(true);
    expect(addressComplete({ street: "A", city: "B", state: "C" })).toBe(false);
  });
});

describe("parseBrasilApiCnpj", () => {
  it("lê endereço, e-mail, telefone, sócios e situação", () => {
    const r = parseBrasilApiCnpj({
      descricao_tipo_de_logradouro: "RUA",
      logradouro: "JARDIM FEDERACAO",
      numero: "439",
      complemento: "",
      bairro: "FEDERACAO",
      municipio: "SALVADOR",
      uf: "BA",
      cep: 40231060,
      email: "GRUPOQUANTSO@GMAIL.COM",
      ddd_telefone_1: "7199148542",
      descricao_situacao_cadastral: "ATIVA",
      qsa: [{ nome_socio: "PHILIPPE SILVA MARTINS" }, { nome_socio: "" }],
    });
    expect(r.address).toEqual({ street: "RUA JARDIM FEDERACAO", number: "439", district: "FEDERACAO", city: "SALVADOR", state: "BA", zip: "40231060" });
    expect(r.email).toBe("grupoquantso@gmail.com");
    expect(r.phone).toBe("7199148542");
    expect(r.partners).toEqual(["PHILIPPE SILVA MARTINS"]);
    expect(r.situation).toBe("ATIVA");
  });
  it("resposta vazia não quebra", () => {
    expect(parseBrasilApiCnpj(null)).toEqual({ address: undefined, email: undefined, phone: undefined, partners: [], situation: undefined });
  });
});
