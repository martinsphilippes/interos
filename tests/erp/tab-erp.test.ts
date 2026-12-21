/**
 * Aba Módulos ERP da ficha (src/components/erp/tab-erp.tsx): a página só mostra a aba a quem tem a chave, mas o
 * componente confere a chave de novo antes de ler o ERP — para a proteção não depender de quem o monta. Sessão de
 * acesso rápido (travada) não tem a chave: nada do ERP é lido, nem chamando o conteúdo interno direto. A relação dos
 * pacotes comerciais com o contrato do cliente só é pedida para quem vê valores (a mesma regra dos preços da aba).
 */
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client, CurrentUser } from "@/domain/types";

const getErpCompanyView = vi.fn(async () => ({ state: "sem_vinculo" }));
vi.mock("@/server/erp/company-view", () => ({ getErpCompanyView }));

const { TabErp } = await import("@/components/erp/tab-erp");
const { resolvePermissions } = await import("@/server/auth/permissions");
const { lockPermissions } = await import("@/server/auth/session-lock");

const admin = { id: "user_admin", name: "Admin", role: "admin", departmentId: "diretoria" } as const;
const verified = { ...admin, permissions: resolvePermissions(admin) } as unknown as CurrentUser;
const locked = { ...admin, permissions: lockPermissions(resolvePermissions(admin)).permissions } as unknown as CurrentUser;
const client = { id: "c1", tradeName: "Cliente", legalName: "Cliente Ltda", address: {} } as unknown as Client;

type Inner = (props: { user: CurrentUser; client: Client; initialView?: string }) => Promise<unknown>;

/** O conteúdo interno (assíncrono) que a aba monta dentro do Suspense. */
function innerOf(element: unknown): { type: Inner; props: { user: CurrentUser; client: Client } } {
  expect(isValidElement(element)).toBe(true);
  const child = (element as ReactElement<{ children: ReactElement }>).props.children;
  expect(isValidElement(child)).toBe(true);
  return child as unknown as { type: Inner; props: { user: CurrentUser; client: Client } };
}

beforeEach(() => getErpCompanyView.mockClear());

describe("aba Módulos ERP", () => {
  it("com a chave: monta o conteúdo, que lê o ERP", async () => {
    const inner = innerOf(TabErp({ user: verified, client }));
    const rendered = await inner.type(inner.props);
    expect(rendered).not.toBeNull();
    expect(getErpCompanyView).toHaveBeenCalledTimes(1);
  });

  it("sessão travada: a aba não monta nada e o ERP não é lido", async () => {
    expect(TabErp({ user: locked, client })).toBeNull();
    expect(getErpCompanyView).not.toHaveBeenCalled();
  });

  it("relação do pacote com o contrato: pedida só para quem vê valores (financeiro.valores.ver)", async () => {
    const inner = innerOf(TabErp({ user: verified, client }));
    await inner.type(inner.props);
    expect(getErpCompanyView.mock.calls.at(-1)).toEqual(["c1", expect.objectContaining({ withPackages: true, withBilling: true })]);

    // Altera módulos (recebe os pacotes para aplicar), mas não vê valores: a visão é pedida sem a relação com o contrato.
    getErpCompanyView.mockClear();
    const all = resolvePermissions(admin);
    const permissions = { ...all, has: (key: string) => key !== "financeiro.valores.ver" && all.has(key as Parameters<typeof all.has>[0]) };
    const noValues = { ...admin, permissions } as unknown as CurrentUser;
    const hidden = innerOf(TabErp({ user: noValues, client }));
    expect(await hidden.type({ user: noValues, client })).not.toBeNull();
    expect(getErpCompanyView).toHaveBeenCalledTimes(1);
    expect(getErpCompanyView.mock.calls.at(-1)).toEqual(["c1", expect.objectContaining({ withPackages: true, withBilling: false })]);
  });

  it("sessão travada chamando o conteúdo interno direto: também não lê o ERP", async () => {
    const inner = innerOf(TabErp({ user: verified, client }));
    expect(await inner.type({ user: locked, client })).toBeNull();
    expect(getErpCompanyView).not.toHaveBeenCalled();
  });
});
