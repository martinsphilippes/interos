/**
 * Resumo do ERP em Administração › Integrações (src/server/erp/admin-view.ts). A tela exige só `admin.integracoes`, que
 * não é chave do ERP: quem decide se os dados de clientes saem é o próprio leitor, pela chave dos Módulos ERP de quem
 * pediu. Sessão de acesso rápido (travada) não tem a chave: empresas vinculadas, alterações pendentes e eventos
 * recebidos não são nem lidos.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/domain/types";

const reads: string[] = [];
vi.mock("@/server/db", () => ({
  list: vi.fn(async (collection: string) => {
    reads.push(collection);
    if (collection === "erp_links") return [{ id: "homologacao__c1", clientId: "c1", status: "ativo" }];
    if (collection === "erp_change_requests") return [{ id: "chg1", clientId: "c1", status: "falhou", kind: "licenca", requestedAt: "2026-11-29T10:00:00.000Z", attempts: 2, nextAttemptAt: null, lastError: { message: "ERP fora do ar" } }];
    return [];
  }),
  getManyByIds: vi.fn(async () => new Map([["c1", { id: "c1", tradeName: "Cliente Sigiloso Ltda" }]])),
}));
vi.mock("@/server/erp/catalog-store", () => ({ getCurrentCatalog: vi.fn(async () => null) }));
const eventsOverview = vi.fn(async () => ({ lastReceivedAt: "2026-11-29T11:00:00.000Z", staleCompanies: 0, recent: [{ id: "e1", type: "upsell.requested", clientId: "c1", erpCompanyId: "emp1", status: "processado", receivedAt: "2026-11-29T11:00:00.000Z", attempts: 1, outcome: "Tarefa criada", error: null }] }));
vi.mock("@/server/erp/inbound", () => ({ getErpEventsOverview: eventsOverview }));

const { getErpAdminSummary } = await import("@/server/erp/admin-view");
const { resolvePermissions } = await import("@/server/auth/permissions");
const { lockPermissions } = await import("@/server/auth/session-lock");

const admin = { role: "admin", departmentId: "diretoria" } as const;
const verified = { ...admin, permissions: resolvePermissions(admin) } as Pick<CurrentUser, "role" | "departmentId" | "permissions">;
const locked = { ...admin, permissions: lockPermissions(resolvePermissions(admin)).permissions } as Pick<CurrentUser, "role" | "departmentId" | "permissions">;

beforeEach(() => {
  reads.length = 0;
  eventsOverview.mockClear();
  vi.stubEnv("ERP_INTERCERT_URL", "https://erp.example");
  vi.stubEnv("ERP_INTERCERT_AMBIENTE", "producao");
  vi.stubEnv("ERP_INTERCERT_TOKEN_LICENCAS", "interos-lic-prd.token");
});
afterEach(() => vi.unstubAllEnvs());

describe("resumo do ERP em Integrações", () => {
  it("login verificado com a chave do ERP: recebe empresas vinculadas, alterações pendentes e eventos", async () => {
    const s = await getErpAdminSummary(verified);
    expect(s.customerData).toBe(true);
    expect(s.linked).toBe(1);
    expect(s.pending.map((p) => p.clientName)).toEqual(["Cliente Sigiloso Ltda"]);
    expect(s.events?.recent).toHaveLength(1);
    expect(reads.sort()).toEqual(["erp_change_requests", "erp_links"]);
    expect(eventsOverview).toHaveBeenCalledTimes(1);
  });

  it("sessão travada (acesso rápido): nada de cliente é lido nem devolvido; só o estado da integração", async () => {
    const s = await getErpAdminSummary(locked);
    expect(s.customerData).toBe(false);
    expect(s.linked).toBe(0);
    expect(s.pending).toEqual([]);
    expect(s.events).toBeNull();
    expect(reads).toEqual([]);
    expect(eventsOverview).not.toHaveBeenCalled();
    expect(JSON.stringify(s)).not.toContain("Cliente Sigiloso");
    // O estado da integração (sem valores) continua disponível para a tela explicar o que falta.
    expect(s.integration.configured).toBe(true);
    expect(s.environmentLabel).toBe("Produção");
    expect(JSON.stringify(s)).not.toContain("interos-lic-prd.token");
  });

  it("perfil sem a chave dos Módulos ERP (mesmo com login verificado) também não recebe dados de clientes", async () => {
    const support = { role: "colaborador", departmentId: "suporte" } as const;
    const s = await getErpAdminSummary({ ...support, permissions: resolvePermissions(support) } as Pick<CurrentUser, "role" | "departmentId" | "permissions">);
    expect(s.customerData).toBe(false);
    expect(reads).toEqual([]);
  });
});
