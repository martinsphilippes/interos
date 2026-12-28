/**
 * Portal do Contador — fronteira de imports (eslint.config.mjs), conferida com o próprio ESLint do projeto:
 * - telas, componentes e APIs do portal não importam banco, guardas internas, nem componentes internos (shell, busca,
 *   notificações); só a camada de dados do portal e a sessão do parceiro;
 * - na camada de dados do portal, só scope.ts fala com o banco (filtro por escritório em toda consulta);
 * - o app do cliente do escritório (AppInter) tem a própria fronteira, com a mesma forma: nem banco, nem portal, nem equipe.
 */
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const eslint = new ESLint({ cwd: root });

/** Mensagens de `no-restricted-imports` ao lintar `code` como se estivesse em `file`. */
async function restricted(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
  return result.messages.filter((m) => m.ruleId === "no-restricted-imports").map((m) => m.message);
}

describe("fronteira de imports do Portal do Contador", () => {
  it("tela do portal: banco, guardas internas e componentes internos são recusados", async () => {
    const page = "src/app/(contador)/portal-contador/sonda/page.tsx";
    const bad = [
      `import { list } from "@/server/db";`,
      `import { docdb } from "@/server/docdb";`,
      `import { requireScreen } from "@/server/auth/session";`,
      `import { listClients } from "@/server/clients/queries";`,
      `import { GlobalSearch } from "@/components/layout/global-search";`,
      `import { NotificationsBell } from "@/components/layout/notifications-bell";`,
      `import { AppShell } from "@/components/layout/app-shell";`,
      `import { ClientCard } from "@/components/clients/client-card";`,
      `import { list } from "../../../../server/db";`,
    ];
    for (const line of bad) expect(await restricted(page, `${line}\nexport const x = 1;\n`), line).toHaveLength(1);
  }, 60_000);

  it("tela do portal: camada do portal, sessão do parceiro, ui/, auth/, files/ e o contêiner de página passam", async () => {
    const page = "src/app/(contador)/portal-contador/sonda/page.tsx";
    const good = [
      `import { getOfficeOverview } from "@/server/accountant-portal/overview";`,
      `import { requirePortalScreen } from "@/server/auth/partner-session";`,
      `import { Button } from "@/components/ui/button";`,
      `import { LogoutButton } from "@/components/auth/logout-button";`,
      `import { PageContainer } from "@/components/layout/page-container";`,
      `import { PortalShell } from "@/components/portal-contador/portal-shell";`,
      `import { FileDropZone } from "@/components/files/file-drop-zone";`,
      `import { formatDate } from "@/lib/format";`,
    ];
    for (const line of good) expect(await restricted(page, `${line}\nexport const x = 1;\n`), line).toEqual([]);
  }, 60_000);

  it("componente do portal segue a mesma fronteira", async () => {
    expect(await restricted("src/components/portal-contador/sonda.tsx", `import { list } from "@/server/db";\nexport const x = 1;\n`)).toHaveLength(1);
  }, 60_000);

  it("camada de dados do portal: só scope.ts fala com o banco", async () => {
    const code = `import { getById } from "../db";\nimport { docdb } from "@/server/docdb";\nexport const x = [getById, docdb];\n`;
    expect(await restricted("src/server/accountant-portal/sonda.ts", code)).toHaveLength(2);
    expect(await restricted("src/server/accountant-portal/scope.ts", code)).toEqual([]);
  }, 60_000);

  it("app do cliente: nem banco, nem portal, nem equipe; só a camada e a sessão dele", async () => {
    const page = "src/app/(cliente)/app/[office]/(dentro)/sonda/page.tsx";
    const bad = [
      `import { list } from "@/server/db";`,
      `import { requirePortalScreen } from "@/server/auth/partner-session";`,
      `import { requireScreen } from "@/server/auth/session";`,
      `import { getAppHome } from "@/server/accountant-portal/client-app";`,
      `import { publishFiles } from "@/server/partners/client-app-files";`,
      `import { PortalShell } from "@/components/portal-contador/portal-shell";`,
      `import { AppShell } from "@/components/layout/app-shell";`,
      `import { list } from "../../../../../../server/db";`,
    ];
    for (const line of bad) expect(await restricted(page, `${line}\nexport const x = 1;\n`), line).toHaveLength(1);
    const good = [
      `import { getHome } from "@/server/client-app/data";`,
      `import { requireAppPage } from "@/server/auth/app-session";`,
      `import { Button } from "@/components/ui/button";`,
      `import { openPdf } from "@/components/files/pdf";`,
      `import { formatDate } from "@/lib/format";`,
    ];
    for (const line of good) expect(await restricted(page, `${line}\nexport const x = 1;\n`), line).toEqual([]);
    expect(await restricted("src/components/client-app/sonda.tsx", `import { list } from "@/server/db";\nexport const x = 1;\n`)).toHaveLength(1);
  }, 60_000);

  it("camada de dados do app do cliente: só data.ts lê o banco", async () => {
    const code = `import { getById } from "../db";\nimport { docdb } from "@/server/docdb";\nexport const x = [getById, docdb];\n`;
    expect(await restricted("src/server/client-app/sonda.ts", code)).toHaveLength(2);
    expect(await restricted("src/server/client-app/data.ts", code)).toEqual([]);
  }, 60_000);

  it("fora do portal nada muda (a regra não vaza para o app interno)", async () => {
    expect(await restricted("src/app/(app)/clientes/sonda/page.tsx", `import { list } from "@/server/db";\nexport const x = 1;\n`)).toEqual([]);
  }, 60_000);
});
