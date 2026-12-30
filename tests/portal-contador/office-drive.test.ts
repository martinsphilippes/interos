/** DriveInter: reconhecer o lugar pelo nome, busca, pastas, mudanças, links e espaço (src/domain/partners/office-drive.ts). Puro. */
import { describe, expect, it } from "vitest";
import {
  DRIVE_TRIAL_OFFICE_BYTES,
  SHARE_MAX_OPENS,
  askDocumentsHref,
  changeFile,
  checkFolderName,
  clientMonth,
  competenceOptions,
  driveFileProblem,
  driveQuota,
  folderLabel,
  folderOptions,
  freeName,
  hiddenFolders,
  placeGuesser,
  quotaProblem,
  renamed,
  searchPlan,
  searchTerms,
  shareMessage,
  shareState,
  whatsappMessageHref,
  type DriveClient,
  type DriveFile,
  type DriveFolder,
  type FileChange,
} from "@/domain/partners/office-drive";

const TODAY = "2026-12-28";
const FOLDERS: DriveFolder[] = [
  { id: "p1", name: "Certidões" },
  { id: "p2", name: "Honorários do sócio", restricted: true },
];
const CLIENTS: DriveClient[] = [
  { id: "pao", name: "Padaria Pão Quente", legalName: "Pão Quente Alimentos Ltda", document: "11222333000181", externalCode: "15" },
  { id: "silva", name: "Mercado Silva", document: "45723174000110", externalCode: "0016" },
  { id: "filhos", name: "Mercado Silva & Filhos", document: "33000167000101" },
  { id: "loja1", name: "Loja Estrela", document: "60746948000112" },
  { id: "loja2", name: "Loja Estrela", document: "00000000000191" },
  { id: "joao", name: "João Pereira Neto", document: "52998224725" },
];
const guess = placeGuesser(CLIENTS, FOLDERS, TODAY);
const base = { organizationId: "org", createdAt: "", updatedAt: "" };
const file = (over: Partial<DriveFile> = {}): DriveFile => ({
  ...base,
  id: "f1",
  officeId: "A",
  clientId: "pao",
  folder: "fiscal",
  competence: "2026-11",
  name: "DAS.pdf",
  terms: [],
  mimeType: "application/pdf",
  size: 10,
  sha256: "",
  storage: "banco",
  chunkSize: 10,
  chunkCount: 1,
  parts: ["x"],
  status: "ativo",
  uploadedById: "ana",
  uploadedByName: "Ana",
  sentMonth: "2026-12",
  log: [],
  ...over,
});
const ctx = { at: "2026-12-28T12:00:00.000Z", today: TODAY, byName: "Ana", folders: FOLDERS, clientName: (id: string) => CLIENTS.find((c) => c.id === id)?.name ?? "?" };
const apply = (f: DriveFile, change: FileChange) => {
  const r = changeFile(f, change, ctx);
  if ("error" in r) throw new Error(r.error);
  return r.file;
};

describe("lugar pelo nome do arquivo", () => {
  it("lê cliente, pasta e mês de um nome comum", () => {
    expect(guess("DAS 11-2026 Padaria Pão Quente.pdf")).toEqual({ client: { id: "pao", by: "nome" }, folder: "fiscal", competence: "2026-11" });
    expect(guess("Folha de pagamento - MERCADO SILVA - nov 2026.pdf")).toEqual({ client: { id: "silva", by: "nome" }, folder: "pessoal", competence: "2026-11" });
  });
  it("acha o cliente pelo CNPJ (com ou sem máscara) e pelo CPF, antes do nome", () => {
    expect(guess("11.222.333-0001-81 guia.pdf").client).toEqual({ id: "pao", by: "documento" });
    expect(guess("DAS_45723174000110_Padaria Pao Quente.pdf").client).toEqual({ id: "silva", by: "documento" });
    expect(guess("IRPF 529.982.247-25 2026.pdf")).toEqual({ client: { id: "joao", by: "documento" }, folder: "fiscal", competence: "2026" });
  });
  it("acha pela razão social e pelo código que abre o nome", () => {
    expect(guess("Balancete PAO QUENTE ALIMENTOS LTDA.pdf")).toEqual({ client: { id: "pao", by: "nome" }, folder: "contabil", competence: undefined });
    expect(guess("0015 - Balancete.pdf").client).toEqual({ id: "pao", by: "codigo" });
    expect(guess("16_DARF_102026.pdf")).toEqual({ client: { id: "silva", by: "codigo" }, folder: "fiscal", competence: "2026-10" });
  });
  it("não confunde o mês com o código do cliente", () => {
    const g = placeGuesser([{ id: "onze", name: "Empresa Onze", document: "1", externalCode: "11" }], [], TODAY);
    expect(g("11-2026 DAS.pdf").client).toBeUndefined();
    expect(g("11 - DAS 10-2026.pdf").client).toEqual({ id: "onze", by: "codigo" });
  });
  it("entre nomes parecidos vale o mais completo; empate fica sem cliente", () => {
    expect(guess("Mercado Silva Filhos DAS.pdf").client?.id).toBe("filhos");
    expect(guess("DAS Mercado Silva.pdf").client?.id).toBe("silva");
    expect(guess("DAS Loja Estrela.pdf").client).toBeUndefined();
    expect(guess("DAS joao pereira.pdf").client).toEqual({ id: "joao", by: "nome" });
    expect(guess("DAS loja.pdf").client).toBeUndefined();
  });
  it("o nome de um cliente dentro do nome de outro não leva o arquivo do outro", () => {
    const client = (id: string, name: string): DriveClient => ({ id, name, document: id.padEnd(14, "0") });
    const g = placeGuesser([client("rocha", "Rocha"), client("filhos", "Rocha e Filhos Transportes Ltda"), client("bella", "Bella"), client("massas", "Bella Massas Restaurante"), client("central", "Padaria Central"), client("norte", "Padaria Central do Norte"), client("casa", "Casa Nova"), client("obras", "Casa Nova Construções")], [], TODAY);
    const of = (name: string) => g(`${name}.pdf`).client?.id;
    expect([of("FOLHA ROCHA E FILHOS 11-2026"), of("HOLERITES ROCHA FILHOS TRANSPORTES"), of("DAS ROCHA 11-2026")]).toEqual(["filhos", "filhos", "rocha"]);
    expect([of("DAS BELLA MASSAS 11-2026"), of("DAS BELLA 11-2026")]).toEqual(["massas", "bella"]);
    expect([of("DAS PADARIA CENTRAL DO NORTE 11-2026"), of("DAS PADARIA CENTRAL 11-2026")]).toEqual(["norte", "central"]);
    expect([of("FOLHA CASA NOVA CONSTRUCOES"), of("FOLHA CASA NOVA")]).toEqual(["obras", "casa"]);
    // Um pedaço do nome de um e o nome inteiro de outro: não dá para saber.
    expect([of("FOLHA ROCHA FILHOS CASA NOVA"), of("FOLHA ROCHA CASA NOVA")]).toEqual([undefined, "casa"]);
  });
  it("pedaço do nome com outra palavra ao lado é de outra empresa: não escolhe", () => {
    const client = (id: string, name: string): DriveClient => ({ id, name, document: id.padEnd(14, "0") });
    const g = placeGuesser([client("praca", "Mercadinho Boa Praça"), client("modas", "Santa Maria Modas"), client("filhos", "Rocha e Filhos Transportes Ltda"), client("bella", "Bella"), client("central", "Padaria Central")], [{ id: "parc", name: "Regularização" }], TODAY);
    const of = (name: string) => g(`${name}.pdf`).client?.id;
    expect(["DAS 122026 Mercadinho Boa Vista", "FOLHA CLINICA SANTA MARIA 11-2026", "DAS ROCHA FILHOS COMERCIAL", "DAS BELLA MASSAS 11-2026", "FOLHA COMERCIAL BELLA"].filter(of)).toEqual([]);
    // Sozinho, cortado ou ao lado de documento, mês, número ou pasta do escritório: continua valendo.
    expect(["DAS 122026 Mercadinho Boa", "MERCADINHO BOA PR 11-2026", "Guias novembro Mercadinho Boa", "Mercadinho Boa - Alteração contratual", "Regularização Mercadinho Boa 2026"].map(of)).toEqual(Array(5).fill("praca"));
    expect(["Junta Comercial Rocha e Filhos", "ROCHA E FILHOS TRANSP DAS", "Recibo de férias Rocha e Filhos dez-26"].map(of)).toEqual(Array(3).fill("filhos"));
    expect(["DAS BELLA 11-2026", "Bella contrato social", "Folha de pagamento Bella"].map(of)).toEqual(Array(3).fill("bella"));
    // Com o nome inteiro de duas palavras ou mais, o resto do arquivo pode ser de quem trabalha lá.
    expect(of("Holerite Padaria Central Maria Souza")).toBe("central");
  });
  it("data, ordem e parcela no começo do nome não são o código do cliente", () => {
    const client = (code: string, name: string): DriveClient => ({ id: code, name, document: code.padEnd(14, "0"), externalCode: code });
    const g = placeGuesser([client("13", "Alfa Comércio"), client("20", "Beta Serviços"), client("2", "Gama Indústria"), client("3", "Delta Obras"), client("101", "Padaria Central")], [], TODAY);
    const none = ["13 SALARIO PADARIA", "13º SALARIO 2026", "13o salário", "20-12-2026 DARF", "20.12.2026 - DARF", "2 via DAS 11-2026", "2a via DAS", "2ª via DAS", "3 TRI IRPJ", "3 parcela IRPJ"];
    expect(none.filter((name) => g(`${name}.pdf`).client)).toEqual([]);
    expect(["13 SALARIO PADARIA CENTRAL", "2 DAS 11-2026", "13_FOLHA", "20 - Balancete", "101 13 SALARIO"].map((name) => g(`${name}.pdf`).client?.id)).toEqual(["101", "2", "13", "20", "101"]);
  });
  it.each([
    ["DAS 11.2026.pdf", "2026-11"],
    ["DAS112026.pdf", "2026-11"],
    ["DAS 2026-11.pdf", "2026-11"],
    ["DAS_202611.pdf", "2026-11"],
    ["DAS 9-2026.pdf", "2026-09"],
    ["Folha novembro de 2026.pdf", "2026-11"],
    ["Folha nov26.pdf", "2026-11"],
    ["Folha 11-26.pdf", "2026-11"],
    ["Folha novembro.pdf", "2026-11"],
    ["Folha março.pdf", "2026-03"],
    ["IRPJ 3º trimestre 2026.pdf", "2026-T3"],
    ["CSLL 2T2026.pdf", "2026-T2"],
    ["Balanço 2025.pdf", "2025"],
    ["Extrato 01-11-2026 a 30-11-2026.pdf", "2026-11"],
    ["extrato_01112026_30112026.pdf", "2026-11"],
    ["35261111222333000181550010000001231000001234-nfe.xml", "2026-11"],
  ])("período de %s", (name, expected) => {
    expect(guess(name).competence).toBe(expected);
  });
  it.each(["DAS vencimento 20-12-2026.pdf", "Recibo 5-12-2026.pdf", "Comprovante 20122026.pdf", "Recibo 2026-12-20.pdf", "Holerite Marco Antonio.pdf", "Pousada Beira Mar DAS.pdf", "Contrato social.pdf", "Lei 1988.pdf"])("sem período em %s", (name) => {
    expect(guess(name).competence).toBeUndefined();
  });
  it.each([
    ["Recibo de férias.pdf", "pessoal"],
    ["Comprovante FGTS.pdf", "pessoal"],
    ["Contrato social consolidado.pdf", "societario"],
    ["Extrato Simples Nacional.pdf", "fiscal"],
    ["Extrato bancário.pdf", "contabil"],
    ["movimento.ofx", "contabil"],
    ["35261111222333000181550010000001231000001234.pdf", "fiscal"],
    ["Certidão negativa.pdf", "p1"],
    ["Honorários do sócio.pdf", "p2"],
    ["Honorários 11-2026.pdf", "financeiro"],
    ["Relatório das vendas.pdf", undefined],
    ["RELATORIO DAS VENDAS 11-2026.pdf", undefined],
    ["RECIBO DAS 11-2026.pdf", "fiscal"],
    ["GUIA DAS PADARIA PAO QUENTE.pdf", "fiscal"],
    ["PADARIA PAO QUENTE DAS NOV26.pdf", "fiscal"],
    ["Guia Simples DAS Pão Quente.pdf", "fiscal"],
    ["foto.jpg", undefined],
  ])("pasta de %s", (name, expected) => {
    expect(guess(name).folder).toBe(expected);
  });
  it("pasta própria vale no singular e no plural; contrato social não é um contrato qualquer", () => {
    const folderOf = (folder: string, name: string) => placeGuesser([], [{ id: "minha", name: folder }], TODAY)(name).folder;
    expect(folderOf("Contratos", "Contrato de aluguel.pdf")).toBe("minha");
    expect(folderOf("Contratos", "Contrato social.pdf")).toBe("societario");
    expect(folderOf("Contratos sociais", "Contrato social.pdf")).toBe("minha");
    expect(folderOf("Imóveis", "Escritura do imóvel.pdf")).toBe("minha");
    expect(folderOf("Notas fiscais", "nota fiscal 123.pdf")).toBe("minha");
    expect(folderOf("Ordens", "ordem de serviço.pdf")).toBe("minha");
  });
  it("aguenta um lote com a base cheia", () => {
    const many = Array.from({ length: 5000 }, (_, i): DriveClient => ({ id: `c${i}`, name: `Empresa Numero ${i}`, document: String(i).padStart(14, "9") }));
    const g = placeGuesser(many, [], TODAY);
    const start = performance.now();
    for (let i = 0; i < 100; i++) expect(g(`DAS 11-2026 Empresa Numero ${i}.pdf`).client?.id).toBe(`c${i}`);
    expect(performance.now() - start).toBeLessThan(4000);
  });
});

describe("busca", () => {
  it("guarda os começos das palavras, sem acento, e o período", () => {
    const terms = searchTerms("Guia DAS112026 Pão.pdf", "2026-11");
    for (const t of ["gu", "guia", "das", "pao", "112026", "11", "2026", "novem", "novembro"]) expect(terms).toContain(t);
    expect(terms).not.toContain("p");
    expect(new Set(terms).size).toBe(terms.length);
  });
  it("junta o nome do cliente com o do arquivo", () => {
    expect(searchPlan("padaria das", CLIENTS)).toEqual([{ terms: ["padaria", "das"] }, { clientId: "pao", terms: ["das"] }]);
    expect(searchPlan("mercado silva", CLIENTS)).toEqual([{ terms: ["mercado", "silva"] }, { clientId: "silva", terms: [] }, { clientId: "filhos", terms: [] }]);
    expect(searchPlan("balancete", CLIENTS)).toEqual([{ terms: ["balancete"] }]);
    expect(searchPlan("45.723.174/0001-10", CLIENTS)[1]).toEqual({ clientId: "silva", terms: [] });
    expect(searchPlan("  ", CLIENTS)).toEqual([]);
  });
});

describe("pastas", () => {
  it("são os departamentos e as do escritório; a reservada só para quem pode", () => {
    expect(folderOptions(FOLDERS, true).map((f) => f.label)).toEqual(["Fiscal", "Contábil", "Pessoal", "Societário", "Financeiro", "Geral", "Certidões", "Honorários do sócio"]);
    expect(folderOptions(FOLDERS, false).map((f) => f.key)).not.toContain("p2");
    expect(hiddenFolders(FOLDERS, false)).toEqual(["p2"]);
    expect(hiddenFolders(FOLDERS, true)).toEqual([]);
    expect(folderLabel("sumiu", FOLDERS)).toBe("Pasta excluída");
  });
  it("não aceita nome repetido, nem o de um departamento", () => {
    expect(checkFolderName("  Alvarás  ", FOLDERS)).toEqual({ name: "Alvarás" });
    expect(checkFolderName("certidoes", FOLDERS)).toHaveProperty("error");
    expect(checkFolderName("certidões", FOLDERS, "p1")).toEqual({ name: "certidões" });
    expect(checkFolderName("Fiscal", FOLDERS)).toHaveProperty("error");
    expect(checkFolderName("x", FOLDERS)).toHaveProperty("error");
  });
});

describe("mudanças", () => {
  it("lixeira guarda quem e até quando; restaurar volta ao lugar", () => {
    const trashed = apply(file(), { kind: "excluir" });
    expect(trashed).toMatchObject({ status: "lixeira", trashedByName: "Ana", purgeOn: "2027-01-27" });
    expect(changeFile(trashed, { kind: "renomear", name: "x.pdf" }, ctx)).toHaveProperty("error");
    const back = apply(trashed, { kind: "restaurar" });
    expect(back).toMatchObject({ status: "ativo", folder: "fiscal", purgeOn: undefined, trashedAt: undefined });
    expect(back.log.map((l) => l.text)).toEqual(["Mandou para a lixeira", "Restaurou da lixeira"]);
    expect(changeFile(back, { kind: "restaurar" }, ctx)).toHaveProperty("error");
  });
  it("volta para Geral quando a pasta foi excluída", () => {
    expect(apply(file({ status: "lixeira", folder: "sumiu" }), { kind: "restaurar" }).folder).toBe("outro");
    expect(apply(file({ status: "lixeira", folder: "p1" }), { kind: "restaurar" }).folder).toBe("p1");
  });
  it("o que muda de cliente deixa de contar como mandado pelo WhatsApp: o cliente certo ainda não recebeu", () => {
    const sent = file({ wa: { at: "2026-12-10T12:00:00.000Z", byName: "Ana", messageId: "m" } });
    expect(apply(sent, { kind: "mover", clientId: "silva" }).wa).toBeUndefined();
    expect(apply(sent, { kind: "mover", folder: "pessoal" }).wa).toEqual(sent.wa);
  });
  it("mover muda só o que foi pedido e refaz a busca", () => {
    const moved = apply(file(), { kind: "mover", competence: "2026-12" });
    expect(moved).toMatchObject({ clientId: "pao", folder: "fiscal", competence: "2026-12" });
    expect(moved.terms).toContain("dezembro");
    expect(moved.log[0].text).toBe("Moveu para Padaria Pão Quente · Fiscal · 12/2026");
    expect(apply(file(), { kind: "mover", clientId: null, competence: null })).toMatchObject({ clientId: null, competence: null, folder: "fiscal" });
    const same = file();
    expect(apply(same, { kind: "mover", folder: "fiscal" })).toBe(same);
  });
  it("renomear mantém a extensão e o histórico não cresce sem fim", () => {
    expect(renamed("DAS.pdf", " Guia de novembro ")).toBe("Guia de novembro.pdf");
    expect(renamed("DAS.pdf", "guia.pdf")).toBe("guia.pdf");
    expect(renamed("DAS.pdf", "guia.exe")).toBe("guia.exe.pdf");
    let f = file();
    for (let i = 0; i < 40; i++) f = apply(f, { kind: "renomear", name: `n${i}.pdf` });
    expect(f.log).toHaveLength(30);
  });
  it("nome repetido ganha número", () => {
    expect(freeName("DAS.pdf", new Set())).toBe("DAS.pdf");
    expect(freeName("DAS.pdf", new Set(["das.pdf", "das (2).pdf"]))).toBe("DAS (3).pdf");
    expect(freeName("leia", new Set(["leia"]))).toBe("leia (2)");
  });
});

describe("limites", () => {
  it("recusa tipo perigoso, certificado, vazio e grande demais", () => {
    expect(driveFileProblem({ name: "guia.pdf", size: 10 })).toBeNull();
    expect(driveFileProblem({ name: "extrato.OFX", size: 10 })).toBeNull();
    expect(driveFileProblem({ name: "pagina.html", size: 10 })).toMatch(/html/);
    expect(driveFileProblem({ name: "semextensao", size: 10 })).toMatch(/sem extensão/);
    expect(driveFileProblem({ name: "empresa.pfx", size: 10 })).toMatch(/Certificado digital/);
    expect(driveFileProblem({ name: "guia.pdf", size: 0 })).toMatch(/vazio/);
    expect(driveFileProblem({ name: "guia.pdf", size: 101 * 1024 * 1024 })).toMatch(/limite/);
  });
  it("espaço: o do escritório ou, sem armazenamento próprio, o de experiência", () => {
    expect(driveQuota("banco", 100)).toBe(DRIVE_TRIAL_OFFICE_BYTES);
    expect(driveQuota("objetos", undefined)).toBe(20 * 1024 ** 3);
    expect(driveQuota("objetos", 1)).toBe(1024 ** 3);
    expect(quotaProblem(90, 10, 100)).toBeNull();
    expect(quotaProblem(91, 10, 100)).toMatch(/acabou/);
  });
});

describe("links", () => {
  it("vale até o fim do último dia; cancelado e abusado não abrem", () => {
    const share = { expiresOn: TODAY, opens: 0 };
    expect(shareState(share, TODAY)).toBe("ativo");
    expect(shareState(share, "2026-12-29")).toBe("expirado");
    expect(shareState({ ...share, opens: SHARE_MAX_OPENS }, TODAY)).toBe("expirado");
    expect(shareState({ ...share, revokedAt: "x" }, TODAY)).toBe("cancelado");
  });
  it("mensagem com os arquivos, o prazo e o endereço", () => {
    const text = shareMessage({ officeName: "Contabilidade Exemplo", names: ["DAS.pdf"], url: "https://x/y", expiresOn: "2027-01-27" });
    expect(text).toContain("Segue o documento:\n• DAS.pdf");
    expect(text).toContain("até 27/01/2027");
    expect(text).toContain("https://x/y");
    expect(shareMessage({ officeName: "E", names: Array.from({ length: 12 }, (_, i) => `a${i}`), url: "u", expiresOn: TODAY })).toContain("e mais 2");
  });
  it("abre a conversa do WhatsApp com a mensagem escrita; sem telefone, ele pergunta para quem", () => {
    expect(whatsappMessageHref("(88) 99999-0000", "Olá & até")).toBe("https://wa.me/5588999990000?text=Ol%C3%A1%20%26%20at%C3%A9");
    for (const phone of [undefined, " - ", "3221-0000"]) expect(whatsappMessageHref(phone, "x")).toBe("https://wa.me/?text=x");
  });
  it("pede ao cliente os documentos do mês", () => {
    const href = askDocumentsHref("+1 415 555 0123", "Contabilidade Exemplo", "2026-11");
    expect(href).toMatch(/^https:\/\/wa\.me\/14155550123\?text=/);
    expect(decodeURIComponent(href)).toContain("escritório Contabilidade Exemplo. Ainda não recebemos os documentos de novembro de 2026");
  });
});

describe("por cliente no mês", () => {
  const files = [file(), file({ folder: "pessoal" }), file({ clientId: "silva" }), file({ clientId: null }), file({ clientId: "saiu" })];
  const clients = [{ id: "pao", name: "Padaria" }, { id: "silva", name: "Mercado" }, { id: "joao", name: "João" }];
  it("conta por pasta e põe primeiro quem não tem nada", () => {
    const rows = clientMonth(files, clients);
    expect(rows.map((r) => [r.id, r.total])).toEqual([["joao", 0], ["silva", 1], ["pao", 2]]);
    expect(rows[2].counts).toEqual({ fiscal: 1, pessoal: 1 });
  });
  it("com uma pasta escolhida, primeiro quem não tem nada nela", () => {
    expect(clientMonth(files, clients, "pessoal").map((r) => r.id)).toEqual(["joao", "silva", "pao"]);
    expect(clientMonth(files, clients, "fiscal").map((r) => r.id)).toEqual(["joao", "silva", "pao"]);
  });
});

describe("períodos oferecidos", () => {
  it("vão do mês que vem a três anos atrás, depois os anos, com o atual da tela", () => {
    const options = competenceOptions(TODAY, "2026-T4");
    expect(options[0]).toEqual({ value: "2026-T4", label: "4º tri/2026" });
    expect(options[1]).toEqual({ value: "2027-01", label: "01/2027" });
    expect(options.at(-1)).toEqual({ value: "2021", label: "Ano 2021" });
    expect(competenceOptions(TODAY, "2026-12")).toHaveLength(44);
  });
});
