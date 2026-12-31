import { NextResponse } from "next/server";
import type { CurrentUser } from "@/domain/types";
import { can, requireApiPermission } from "@/server/auth/session";
import { dateKey, formatDateTime } from "@/lib/format";
import { getCommercialCatalog } from "@/server/products/catalog";
import { blankTemplateContent, currentTemplateContent } from "@/server/products/import/export";
import { loadImportContext } from "@/server/products/import/state";
import { buildProductTemplate, type TemplateContent } from "@/server/products/import/template";
import { fileDenied, fileProblem } from "@/server/files/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Cadastro atual: cada parte além dos produtos só vem se o perfil vê a tela dela. */
async function currentContent(user: CurrentUser, generatedAt: string): Promise<TemplateContent> {
  const { state, catalog } = await loadImportContext();
  return currentTemplateContent(
    state,
    catalog,
    {
      equipment: can(user, "operacao.estoque.ver"),
      implementation: can(user, "implantacao.checklists.ver"),
      fiscal: can(user, "financeiro.faturamento.configuracao.ver"),
      modules: can(user, "admin.produtos.modulos.ver"),
      packages: can(user, "admin.produtos.pacotes.ver"),
    },
    generatedAt,
  );
}

/**
 * Modelo da planilha de cadastro de produtos (o mesmo que Admin › Produtos › Importar planilha lê):
 * GET /api/produtos/modelo — com o cadastro atual, para revisar ou alterar em massa e importar de volta;
 * GET /api/produtos/modelo?modelo=vazio — em branco (só o catálogo do ERP em uso e os pacotes de partida).
 *
 * Acesso: sem sessão → 401 JSON; exige admin.produtos.importar (quem baixa é quem importa) → 403 JSON. O que ficou de
 * fora (por permissão ou por não caber) é avisado no Leia-me e não muda ao importar. Não grava nada e, como a
 * exportação de relatórios, não gera evento de auditoria.
 */
export async function GET(request: Request) {
  const user = await requireApiPermission("admin.produtos.importar");
  if (user instanceof Response) return fileDenied(request, user);
  const blank = new URL(request.url).searchParams.get("modelo") === "vazio";
  const now = new Date();

  try {
    const generatedAt = formatDateTime(now);
    const content = blank ? blankTemplateContent(await getCommercialCatalog(), generatedAt) : await currentContent(user, generatedAt);
    const body = await buildProductTemplate(content);
    const fileName = blank ? "INTEROS_modelo_cadastro_produtos.xlsx" : `INTEROS_cadastro_produtos_${dateKey(now)}.xlsx`;
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        "Content-Type": XLSX,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Length": String(body.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error(`[produtos] falha ao gerar o modelo de cadastro (${blank ? "em branco" : "com o cadastro atual"})`, error);
    return fileProblem(request, 500, "Não foi possível gerar a planilha. Tente de novo em instantes.");
  }
}
