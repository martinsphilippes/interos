/**
 * Verificador de cobertura (A15/A21): o analisador reconhece guarda, helper local, chave divergente e chave
 * inexistente (árvore sintética), e no repositório real as categorias ESTRUTURAIS estão zeradas — só faltam as
 * guardas de página/action/API, que são a lista de trabalho da fase seguinte (modo relatório).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { analyzeAccess, type FindingKind } from "../../scripts/check-access/analyze";

const tmp = mkdtempSync(path.join(os.tmpdir(), "check-access-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function put(file: string, content: string) {
  const full = path.join(tmp, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
}

describe("analisador (árvore sintética)", () => {
  put(
    "src/app/(app)/tarefas/page.tsx",
    `import { requireScreen } from "@/server/auth/session";
export default async function Page() { await requireScreen("operacao.tarefas"); return null; }`,
  );
  put(
    "src/app/(app)/vendas/pipeline/page.tsx",
    `import { requireScreen } from "@/server/auth/session";
export default async function Page() { await requireScreen("vendas.central"); return null; }`,
  );
  put("src/app/(app)/workflow/page.tsx", `export default async function Page() { return null; }`);
  put("src/app/(app)/inventada/page.tsx", `export default async function Page() { return null; }`);
  put(
    "src/server/tasks/actions.ts",
    `"use server";
import { can, requirePermission } from "@/server/auth/session";
async function guard() { return requirePermission("operacao.tarefas.editar"); }
export async function createTask() { await requirePermission("operacao.tarefas.criar"); }
export async function updateTask() { await guard(); }
export async function toggleChecklistItem() { await requirePermission("vendas.pipeline.ver"); }
export async function addChecklistItem() { return can({} as never, "operacao.tarefas.inexistente" as never); }
export const naoCatalogada = async () => {};`,
  );
  put(
    "src/app/api/relatorios/[tipo]/route.ts",
    `import { requireApiPermission } from "@/server/auth/session";
export async function GET() { const u = await requireApiPermission("gestao.relatorios.exportar"); return u as Response; }`,
  );
  put("src/app/api/nova/route.ts", `export async function POST() { return new Response(null); }`);

  const report = analyzeAccess(tmp);
  const of = (kind: FindingKind) => report.findings.filter((f) => f.kind === kind).map((f) => f.target);

  it("página com a tela dona passa; tela diferente, sem guarda e sem tela são acusadas", () => {
    expect(of("pagina-sem-guarda")).toEqual(["src/app/(app)/inventada/page.tsx", "src/app/(app)/workflow/page.tsx"]);
    expect(of("pagina-tela-divergente")).toEqual(["src/app/(app)/vendas/pipeline/page.tsx"]);
    expect(of("pagina-sem-tela")).toEqual(["src/app/(app)/inventada/page.tsx"]);
  });

  it("action: requirePermission direto ou por helper local passa; chave fora do dono e função sem dono são acusadas", () => {
    const sem = of("funcao-sem-guarda");
    expect(sem).toContain("src/server/tasks/actions.ts#addChecklistItem");
    expect(sem).not.toContain("src/server/tasks/actions.ts#createTask");
    expect(sem).not.toContain("src/server/tasks/actions.ts#updateTask");
    expect(of("funcao-chave-divergente")).toEqual(["src/server/tasks/actions.ts#toggleChecklistItem"]);
    expect(of("funcao-sem-dono")).toEqual(["src/server/tasks/actions.ts#naoCatalogada"]);
  });

  it("API: requireApiPermission passa; handler novo sem guarda nem isenção é acusado", () => {
    expect(of("api-sem-guarda")).toEqual(["src/app/api/nova/route.ts#POST"]);
  });

  it("chave inexistente no catálogo é acusada com arquivo e linha", () => {
    expect(of("chave-inexistente")).toEqual(["src/server/tasks/actions.ts:7"]);
  });

  it("guards do catálogo sem função e telas sem página aparecem (a árvore sintética só tem parte do app)", () => {
    expect(of("guard-sem-funcao").length).toBeGreaterThan(0);
    expect(of("tela-sem-pagina").length).toBeGreaterThan(0);
  });
});

describe("analisador — Portal do Contador (árvore sintética)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "check-access-portal-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, content: string) => {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  // Certo: guarda do portal com a tela dona; layout com a sessão do parceiro; 404 isento exigindo o parceiro.
  write(
    "src/app/(contador)/portal-contador/page.tsx",
    `import { requirePortalScreen } from "@/server/auth/partner-session";
export default async function Page() { await requirePortalScreen("contador.visao-geral"); return null; }`,
  );
  write(
    "src/app/(contador)/portal-contador/layout.tsx",
    `import { requirePartner } from "@/server/auth/partner-session";
export default async function Layout({ children }: { children: unknown }) { await requirePartner(); return children; }`,
  );
  write(
    "src/app/(contador)/portal-contador/[...slug]/page.tsx",
    `import { notFound } from "next/navigation";
import { requirePartner } from "@/server/auth/partner-session";
export default async function Page() { await requirePartner(); notFound(); }`,
  );
  // Errado: página do portal com a guarda interna (a tela do portal nunca vale para o público interno, mas o código
  // fica errado e a página ficaria sem a sessão do parceiro).
  write(
    "src/app/(contador)/portal-contador/perfil/page.tsx",
    `import { requireScreen } from "@/server/auth/session";
export default async function Page() { await requireScreen("contador.perfil"); return null; }`,
  );
  // Errado: página do grupo (contador) fora de /portal-contador, e layout do grupo sem a sessão do parceiro.
  write("src/app/(contador)/outra/page.tsx", `import { requirePortalScreen } from "@/server/auth/partner-session";
export default async function Page() { await requirePortalScreen("contador.visao-geral"); return null; }`);
  write("src/app/(contador)/outra/layout.tsx", `export default function Layout({ children }: { children: unknown }) { return children; }`);
  // Errado: página interna com a guarda do portal; action interna com chave do portal; guarda do portal com chave interna.
  write(
    "src/app/(app)/tarefas/page.tsx",
    `import { requirePortalScreen } from "@/server/auth/partner-session";
export default async function Page() { await requirePortalScreen("operacao.tarefas"); return null; }`,
  );
  write(
    "src/server/tasks/actions.ts",
    `"use server";
import { requirePermission } from "@/server/auth/session";
import { canPortal } from "@/server/auth/permissions";
export async function createTask() { await requirePermission("operacao.tarefas.criar"); return canPortal({} as never, "contador.visao-geral.ver"); }
export async function updateTask() { await requirePermission("contador.perfil.ver" as never); }`,
  );

  const report = analyzeAccess(root);
  const of = (kind: FindingKind) => report.findings.filter((f) => f.kind === kind);
  const targets = (kind: FindingKind) => of(kind).map((f) => f.target);

  it("página do portal com requirePortalScreen da tela dona, layout com requirePartner e 404 isento passam", () => {
    const all = report.findings.map((f) => f.target);
    expect(all).not.toContain("src/app/(contador)/portal-contador/page.tsx");
    expect(all).not.toContain("src/app/(contador)/portal-contador/layout.tsx");
    expect(all).not.toContain("src/app/(contador)/portal-contador/[...slug]/page.tsx");
    expect(report.totals.portalPages).toBe(4);
  });

  it("página do portal com a guarda interna: audiência trocada e sem a guarda do portal", () => {
    expect(targets("audiencia-trocada")).toContain("src/app/(contador)/portal-contador/perfil/page.tsx");
    expect(targets("pagina-sem-guarda")).toContain("src/app/(contador)/portal-contador/perfil/page.tsx");
    expect(of("pagina-sem-guarda").find((f) => f.target.endsWith("perfil/page.tsx"))?.detail).toContain('requirePortalScreen("contador.perfil")');
  });

  it("grupo (contador) fora de /portal-contador e layout do grupo sem requirePartner são acusados", () => {
    expect(of("audiencia-trocada").find((f) => f.target === "src/app/(contador)/outra/page.tsx")?.detail).toContain("fora de /portal-contador");
    expect(targets("layout-sem-guarda")).toEqual(["src/app/(contador)/outra/layout.tsx"]);
  });

  it("página interna com a guarda do portal e chaves do público errado são acusadas", () => {
    const crossed = targets("audiencia-trocada");
    expect(crossed).toContain("src/app/(app)/tarefas/page.tsx");
    // canPortal com chave do portal é o uso certo; requirePermission com chave do portal, não.
    expect(crossed).toContain("src/server/tasks/actions.ts:5");
    expect(crossed).not.toContain("src/server/tasks/actions.ts:4");
    // requirePortalScreen("operacao.tarefas"): chave interna em guarda do portal.
    expect(of("audiencia-trocada").some((f) => f.target.startsWith("src/app/(app)/tarefas/page.tsx:") && f.detail.includes("chave interna"))).toBe(true);
  });
});

describe("analisador — app do cliente do escritório (árvore sintética)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "check-access-app-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, content: string) => {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  const APP = "src/app/(cliente)/app/[office]";
  // Certo: página, rota e função com a guarda do app; a entrada é isenta.
  write(`${APP}/(dentro)/page.tsx`, `import { requireAppPage } from "@/server/auth/app-session";
export default async function Page() { await requireAppPage("x"); return null; }`);
  write(`${APP}/entrar/page.tsx`, `export default async function Page() { return null; }`);
  write(`${APP}/arquivos/route.ts`, `import { requireAppRequest } from "@/server/auth/app-session";
const guard = () => requireAppRequest("x", "gravar");
export async function POST() { await guard(); return new Response(null); }
export async function PUT() { return new Response(null); }`);
  write(
    "src/server/client-app/actions.ts",
    `"use server";
import { requireAppAction } from "@/server/auth/app-session";
export async function leaveAppAction() {}
export async function seeDocumentAction() { await requireAppAction("x"); }
export async function novaAction() {}`,
  );
  // Errado: sem guarda; guarda de outro público; página do grupo fora de /app; /app fora do grupo.
  write(`${APP}/(dentro)/sem-guarda/page.tsx`, `export default async function Page() { return null; }`);
  write(`${APP}/(dentro)/trocada/page.tsx`, `import { requirePortalScreen } from "@/server/auth/partner-session";
export default async function Page() { await requirePortalScreen("contador.app"); return null; }`);
  write("src/app/(cliente)/fora/page.tsx", `import { requireAppPage } from "@/server/auth/app-session";
export default async function Page() { await requireAppPage("x"); return null; }`);
  write("src/app/app/solta/page.tsx", `export default async function Page() { return null; }`);
  write("src/server/tasks/outra.ts", `import { requireAppAction } from "@/server/auth/app-session";
export async function run() { await requireAppAction("x"); }`);

  const report = analyzeAccess(root);
  const targets = (kind: FindingKind) => report.findings.filter((f) => f.kind === kind).map((f) => f.target);

  it("página, rota (inclusive por helper) e função com a guarda do app passam; a entrada é isenta", () => {
    const all = report.findings.map((f) => f.target);
    for (const ok of [`${APP}/(dentro)/page.tsx`, `${APP}/entrar/page.tsx`, `${APP}/arquivos/route.ts#POST`, "src/server/client-app/actions.ts#leaveAppAction", "src/server/client-app/actions.ts#seeDocumentAction"]) expect(all).not.toContain(ok);
    expect(report.totals).toMatchObject({ clientPages: 5, clientServerFunctions: 3, clientHandlers: 2 });
  });

  it("sem a guarda do app, são acusadas", () => {
    expect(targets("pagina-sem-guarda")).toEqual([`${APP}/(dentro)/sem-guarda/page.tsx`, `${APP}/(dentro)/trocada/page.tsx`, "src/app/app/solta/page.tsx"]);
    expect(targets("api-sem-guarda")).toEqual([`${APP}/arquivos/route.ts#PUT`]);
    expect(targets("funcao-sem-guarda")).toEqual(["src/server/client-app/actions.ts#novaAction"]);
  });

  it("guarda de outro público, página fora do lugar e guarda do app na equipe são acusadas", () => {
    expect(targets("audiencia-trocada")).toEqual([`${APP}/(dentro)/trocada/page.tsx`, "src/app/(cliente)/fora/page.tsx", "src/app/app/solta/page.tsx", "src/server/tasks/outra.ts"]);
  });
});

describe("repositório real", () => {
  const report = analyzeAccess(path.resolve(__dirname, "../.."));
  const count = (kind: FindingKind) => report.findings.filter((f) => f.kind === kind).length;

  // 238 = 235 + savePermissionProfile/saveUserPermissionOverrides/saveActiveModules (futureGuards de admin.acessos.gerir).
  // Etapa 6B (D31): + página pública /portal/[token] (isenta) e 3 actions do portal (gerar, enviar, revogar).
  // Etapa CP/CR 1: + página /financeiro/cadastros e 10 actions dos cadastros financeiros.
  // Modo restrito das exceções: + previewUserPermissionOverrides (prévia antes de salvar).
  // Central de Atendimento parte 2: + 5 actions (modelo na conversa, salvar/sincronizar modelos, respostas rápidas, automáticas).
  // Parte 3: + página /comunicacao/historico, 3 actions (reabrir, exportar, atendimento do usuário) e o webhook de e-mail.
  // Fases 0 e 2: + páginas supervisao, supervisao/tv e ativacao e 7 actions (supervisão, pausas, alertas, gravação).
  // Fase 3: + páginas ligacoes, correio-de-voz e pabx, 8 actions de telefonia e 7 rotas de voz (5 da Twilio, isentas por assinatura).
  // Fase 4: + 4 actions da supervisão de ligações, 4 do envio agendado de relatórios e a rota monitor-end (isenta por assinatura).
  // Fase 5: + 6 actions de conexão dos canais (Meta e Telegram), 1 do chat do site; rotas: retorno do login da Meta
  // (com permissão), webhooks da Meta (GET/POST) e do Telegram e as 3 do chat do site (isentas: assinatura/token).
  // Troca de versão: + rota pública /api/versao (isenta: só o id do deploy, sem dados).
  // Reajuste anual: + 4 actions do cadastro de índices (salvar, desativar, lançar mês, atualizar agora) e 2 do contrato
  // (aplicar e dispensar o reajuste). Corrigir signatário: + 1 action. Faturamento: + página /financeiro/faturamento,
  // 8 actions (dados, cancelar, dispensar/desfazer, mensagem/enviar, configuração fiscal e perfil do produto) e 2 rotas
  // (registrar a nota com PDF/XML e baixar o arquivo). Estoque: + página /estoque e 10 actions (item, entrada, saída,
  // devolução, séries do item, ajuste, separar, reservar pelo contrato, liberar e configuração). Compras: + página
  // /compras e 9 actions (criar, editar, enviar, cancelar, aprovar, devolver, receber, refazer o título e configuração).
  // Comprovantes do consentimento LGPD: + 1 action (remover) e 4 rotas (abrir o envio, mandar parte, concluir, abrir/baixar).
  // Documentos do cliente: + 1 action (remover) e 4 rotas (abrir o envio, mandar parte, concluir, abrir/baixar).
  // Gestão de Produtos: + 8 actions (ficha, preço criar/cancelar, pacote criar/editar/versão/cancelar, detalhe da unidade).
  // Portal do Contador (fundação): + /portal-contador, /portal-contador/perfil e o 404 do portal (isento, com requirePartner).
  // Fundação parte 2: + /portal-contador/equipe, /admin/parceiros e /admin/parceiros/[id]; 11 actions da Administração ›
  // Parceiros, 4 da tela Equipe, a troca de escritório e o acesso rápido do parceiro (isento: pré-login, fora de produção).
  // Carteira (consulta): + /portal-contador/clientes e a ficha /portal-contador/clientes/[id].
  // Carteira fase 2: + 2 actions do portal (cadastrar cliente, pedir correção) e 2 da administração (aprovar, recusar).
  // Certificados (seção 7.6): + página /certificados e 4 actions (vender, agendar, emitir, cancelar).
  // Certificados pelo portal (seção 7.7): + /portal-contador/certificados e a action de venda do escritório.
  // Venda de pacotes do ERP pelo portal (seção 7.9, parte 1): + a action da venda do pacote pelo portal em Produtos › Pacotes.
  // Parte 2: + /portal-contador/vendas e a action de venda do escritório.
  // Bradesco (parte 1): + 3 actions em Integrações (enviar e remover o certificado, salvar a chave Pix).
  // Bradesco (parte 2a): + 2 actions (gerar o certificado de homologação, testar a conexão).
  // Bradesco (parte 2b-1): + 2 actions (salvar os dados do contrato de cobrança, emitir o boleto de teste).
  // Senha sem e-mail no Portal do Contador: + 2 actions (definir a senha provisória na Administração › Parceiros; criar
  // ou trocar a própria senha no portal) e a página isenta /portal-contador/criar-senha (destino da troca obrigatória).
  // Bradesco (parte 2b-2c-1): + 2 actions em Cobranças (emitir o boleto no banco, liberar nova emissão).
  // Portal do Contador: + 1 action (seguir com a senha provisória no primeiro acesso).
  // Bradesco (parte 2b-2c-2b): + 1 action em Cobranças (conferir o pagamento no banco).
  // Bradesco (parte 2b-2d-1): + 1 handler de API (o PDF do boleto da cobrança, /api/financeiro/cobrancas/[id]/boleto).
  // Planilha de cadastro de produtos: + 2 actions em Produtos (prévia e gravação da importação) e + 1 handler de API
  // (baixar o modelo em branco ou com o cadastro atual, /api/produtos/modelo).
  // Meus clientes do Portal do Contador: + 2 páginas e 5 actions (salvar, situação, ler planilha, importar, indicar).
  // TaskInter do Portal do Contador: + 2 páginas (tarefas, rotinas) e 8 actions (criar e mudar tarefa; salvar, pausar,
  // excluir e adicionar rotinas; responsáveis por cliente; etiquetar clientes).
  // AppInter, lado do escritório: + 1 página (App dos clientes) e 20 actions (pedidos, documentos, solicitações, acesso,
  // prévia, marca e regras). App do cliente (público próprio): + 12 páginas (2 isentas: entrar e convite), 13 funções
  // (4 isentas: entrar e sair), 8 rotas sob /app e 1 rota de cron (isenta: o resumo das 9h).
  // Financeiro do escritório: + 4 páginas (movimento, honorários, resultado, ajustes), 9 actions e 1 handler de API (a
  // planilha) no portal; + 1 action em Equipe (liberar o financeiro a uma pessoa); + 1 página pública, isenta (a cobrança
  // por link); + 2 páginas e 1 função no app do cliente (as contas com o escritório).
  // Assistente de IA: + 1 página, 3 actions (nome e compartilhar, excluir, avaliar) e 1 handler de API (a pergunta) no portal.
  // Dados sugeridos no contrato: + 1 action em Contratos (consultar CNPJ/CEP na BrasilAPI para o faturamento).
  // XMLInter: + 1 página, 11 actions (desfazer a importação, abrir e excluir notas, conferir chaves, pedido, sem movimento,
  // dispensar e voltar a cobrar números, cadastrar e excluir sem cliente, exportar) e 5 handlers de API (receber os XML,
  // encerrar a importação, baixar um, a planilha e o arquivo da exportação) no portal.
  // WhatsApp pela tela: + 3 actions (salvar os dados da Meta, pausar e assinar o app na conta).
  // Bradesco (parte 2b-2d-4): + 1 rota de cron, isenta (o banco de hora em hora, /api/cron/banco).
  // ConnectInter: + 6 páginas (conversas, envios, novo envio, um envio, modelos e ajustes), 19 actions (organizar a
  // conversa, recado, guardar no DriveInter, tarefa, reservar, excluir, mensagem apagada, envio em lote, modelos, números,
  // ajustes e respostas prontas) e 15 handlers de API (lista, conversa, mensagem, anexos, arquivos, envios e números) no
  // portal; + 2 isentos: os avisos da Meta (/api/webhooks/connectinter) e a rotina de 5 em 5 minutos (/api/cron/conversas).
  // Comissões v3: + página /financeiro/remuneracao-variavel e 4 actions (simular comissão, salvar e ativar plano, fechar
  // a remuneração variável).
  // Tela «Carnês»: + página /financeiro/carnes e 6 actions (prévia, gerar, fila, emitir o que falta, impresso, aviso).
  it("inventário: 161 páginas (16 isentas; 31 do Portal do Contador; 14 do app do cliente), 562 funções 'use server' (8 isentas; 97 do portal; 14 do app), 84 handlers de API (28 isentos) e 8 rotas do app", () => {
    expect(report.totals).toMatchObject({ pages: 161, pagesExempt: 16, serverFunctions: 562, serverFunctionsExempt: 8, apiHandlers: 84, apiExempt: 28, portalPages: 31, portalServerFunctions: 97, portalApiHandlers: 29, clientPages: 14, clientServerFunctions: 14, clientHandlers: 8 });
  });

  it("categorias estruturais zeradas: toda página/função/rota tem dono, toda chave existe, todo guard aponta para função, nenhum público trocado", () => {
    for (const kind of ["pagina-sem-tela", "pagina-tela-divergente", "funcao-sem-dono", "funcao-chave-divergente", "chave-inexistente", "tela-sem-pagina", "guard-sem-funcao", "audiencia-trocada", "layout-sem-guarda"] as const) {
      expect(report.findings.filter((f) => f.kind === kind), kind).toEqual([]);
    }
  });

  it("guardas ainda não aplicadas (lista da fase seguinte) não crescem: páginas ≤ 79, actions ≤ 232, APIs ≤ 1", () => {
    expect(count("pagina-sem-guarda")).toBeLessThanOrEqual(79);
    expect(count("funcao-sem-guarda")).toBeLessThanOrEqual(232);
    expect(count("api-sem-guarda")).toBeLessThanOrEqual(1);
  });
});
