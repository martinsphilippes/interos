"use client";
/**
 * Baixar o modelo da planilha de cadastro de produtos (GET /api/produtos/modelo): com o cadastro atual, para revisar ou
 * alterar em massa e importar de volta, ou em branco. Baixa por fetch, e não por link direto, para mostrar o andamento
 * (gerar com o cadastro leva alguns segundos) e explicar a falha em vez de salvar um JSON de erro como planilha.
 * Usado no cabeçalho de Admin › Produtos e no passo 1 da janela de importação.
 */
import * as React from "react";
import { ChevronDown, Download, FilePlus2, FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";

/** "atual": com o cadastro atual; "vazio": só a estrutura, o catálogo do ERP e os pacotes de partida. */
export type ProductTemplateKind = "atual" | "vazio";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const URL_OF: Record<ProductTemplateKind, string> = { atual: "/api/produtos/modelo", vazio: "/api/produtos/modelo?modelo=vazio" };
/** Só se o servidor não mandar o nome (o normal é vir no Content-Disposition, com a data no do cadastro atual). */
const DEFAULT_NAME: Record<ProductTemplateKind, string> = { atual: "INTEROS_cadastro_produtos.xlsx", vazio: "INTEROS_modelo_cadastro_produtos.xlsx" };
const GENERIC_ERROR = "Não foi possível gerar a planilha. Tente de novo em instantes.";

function fileNameOf(response: Response, kind: ProductTemplateKind): string {
  const match = /filename="([^"]+)"/i.exec(response.headers.get("Content-Disposition") ?? "");
  return match?.[1] ?? DEFAULT_NAME[kind];
}

/** Mensagem da recusa: a do servidor (sessão, permissão, falha ao gerar) ou uma genérica. */
async function refusalOf(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" && body.error ? body.error : GENERIC_ERROR;
}

function save(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Baixa um modelo por vez; `pending` diz qual está sendo gerado. */
export function useProductTemplateDownload() {
  const [pending, setPending] = React.useState<ProductTemplateKind | null>(null);
  const busy = React.useRef(false);

  const download = React.useCallback(async (kind: ProductTemplateKind) => {
    if (busy.current) return;
    busy.current = true;
    setPending(kind);
    try {
      const response = await fetch(URL_OF[kind], { cache: "no-store" });
      if (!response.ok) {
        toast.error(await refusalOf(response));
        return;
      }
      // Defesa: qualquer coisa que não seja a planilha (página de erro de um proxy, por exemplo) não vira um .xlsx.
      if (!(response.headers.get("Content-Type") ?? "").startsWith(XLSX)) {
        toast.error(GENERIC_ERROR);
        return;
      }
      save(await response.blob(), fileNameOf(response, kind));
      toast.success(kind === "atual" ? "Planilha baixada com o cadastro atual. Comece pela aba Leia-me." : "Modelo em branco baixado. Comece pela aba Leia-me.");
    } catch {
      toast.error("Sem conexão com o INTEROS. Confira a internet e tente de novo.");
    } finally {
      busy.current = false;
      setPending(null);
    }
  }, []);

  return { pending, download };
}

const OPTIONS: { kind: ProductTemplateKind; icon: React.ReactNode; title: string; hint: string }[] = [
  { kind: "atual", icon: <FileSpreadsheet />, title: "Com o cadastro atual", hint: "Para revisar ou alterar em massa e importar de volta. O que você não mexer fica como está." },
  { kind: "vazio", icon: <FilePlus2 />, title: "Em branco", hint: "Só a estrutura: para cadastrar do zero ou enviar a alguém que não deve ver preços e cadastros." },
];

/** Botão do cabeçalho: menu com as duas versões do modelo. */
export function DownloadProductTemplateMenu() {
  const { pending, download } = useProductTemplateDownload();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" loading={pending !== null}>
          {pending ? (
            "Gerando planilha…"
          ) : (
            <>
              <Download /> Baixar modelo <ChevronDown />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        {OPTIONS.map((option) => (
          <DropdownMenuItem key={option.kind} className="items-start py-2 [&_svg]:mt-0.5 [&_svg]:shrink-0" onSelect={() => void download(option.kind)}>
            {option.icon}
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium text-foreground">{option.title}</span>
              <span className="text-xs text-muted">{option.hint}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Passo 1 da janela de importação: as duas versões lado a lado. Sem o laranja (ação principal), que na janela é de
 * "Gravar": quem abre a janela já com a planilha pronta vai direto ao passo 2.
 */
export function DownloadProductTemplateStep() {
  const { pending, download } = useProductTemplateDownload();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" loading={pending === "atual"} disabled={pending !== null} onClick={() => void download("atual")}>
          {pending === "atual" ? null : <FileSpreadsheet />} Com o cadastro atual
        </Button>
        <Button type="button" size="sm" variant="outline" loading={pending === "vazio"} disabled={pending !== null} onClick={() => void download("vazio")}>
          {pending === "vazio" ? null : <FilePlus2 />} Em branco
        </Button>
      </div>
      <p className="text-xs text-muted">
        Com o cadastro atual: para revisar ou alterar em massa (o que você não mexer fica como está). Em branco: para começar do zero ou enviar a alguém que não deve ver preços e
        cadastros.
      </p>
    </div>
  );
}
