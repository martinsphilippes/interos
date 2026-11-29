"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, PlugZap, RefreshCw, RotateCw, XCircle } from "lucide-react";
import { importErpCatalogAction, reprocessErpChangesAction, testErpConnectionAction } from "@/server/erp/actions";
import type { ErpConnectionTest } from "@/server/erp/connection-test";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

const API_NAMES = { licencas: "Licenças e módulos", provisionamento: "Criação e vínculo de empresas", torre: "Torre de Controle" } as const;

/** Resultado do "Testar conexão": uma linha por credencial, sem nenhum segredo (só o identificador público). */
function ConnectionResult({ test }: { test: ErpConnectionTest }) {
  const mainHost = test.checks[0]?.host ?? null;
  return (
    <ul className="w-full max-w-md rounded-lg border border-border px-3 py-2 text-xs" aria-live="polite">
      {test.checks.map((c) => (
        <li key={c.api} className="flex items-start gap-2 py-1">
          {c.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success-fg" aria-hidden /> : <XCircle className="mt-0.5 size-3.5 shrink-0 text-danger-fg" aria-hidden />}
          <span className="min-w-0">
            <span className="font-medium">{API_NAMES[c.api]}:</span>{" "}
            {c.ok ? (
              <>
                aceita{c.credentialId ? <span className="font-mono"> ({c.credentialId})</span> : null}
                {c.companies === null ? " · só empresas vinculadas ao INTEROS" : ` · lista fechada de ${c.companies} empresa(s)`}
              </>
            ) : (
              <>
                <span className="sr-only">não passou. </span>
                {c.message ?? "Não passou."}
              </>
            )}
            {/* O endereço chamado aparece quando falhou ou quando esta função usa um endereço diferente do principal. */}
            {c.host && (!c.ok || c.host !== mainHost) ? <span className="block font-mono text-muted">{c.host}</span> : null}
          </span>
        </li>
      ))}
      <li className="border-t border-border pt-1.5 text-muted">Este teste não altera nenhuma empresa. A assinatura das licenças só é provada na primeira gravação, e o segredo dos avisos, no primeiro aviso recebido do ERP.</li>
    </ul>
  );
}

export function ErpAdminActions({ canImport, canReprocess, canTest = false, pending }: { canImport: boolean; canReprocess: boolean; canTest?: boolean; pending: number }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"import" | "reprocess" | "test" | null>(null);
  const [test, setTest] = React.useState<ErpConnectionTest | null>(null);
  if (!canImport && !canReprocess && !canTest) return null;
  const buttons = (
    <div className="flex flex-wrap gap-2">
      {canTest ? (
        <Button
          variant="outline"
          size="sm"
          loading={busy === "test"}
          disabled={Boolean(busy)}
          onClick={async () => {
            setBusy("test");
            setTest(null); // resultado anterior não fica na tela como se fosse deste teste
            const res = await testErpConnectionAction().catch(() => ({ ok: false as const, error: "A conexão caiu." }));
            setBusy(null);
            if (!res.ok) return void toast.error(res.error);
            setTest(res.data);
            if (res.data.ok) toast.success("O ERP aceitou as três credenciais.");
            else toast.error("Uma ou mais credenciais não passaram. Veja o detalhe abaixo dos botões.");
          }}
        >
          <PlugZap aria-hidden /> Testar conexão
        </Button>
      ) : null}
      {canImport ? (
        <Button
          variant="outline"
          size="sm"
          loading={busy === "import"}
          disabled={Boolean(busy)}
          onClick={async () => {
            setBusy("import");
            const res = await importErpCatalogAction().catch(() => ({ ok: false as const, error: "A conexão caiu." }));
            setBusy(null);
            if (res.ok) toast.success(res.data.status === "nova_versao" ? `Catálogo ${res.data.version} importado: ${res.data.added} novo(s), ${res.data.changed} alterado(s), ${res.data.removed} removido(s).` : `Catálogo ${res.data.version} conferido: sem mudança.`);
            else toast.error(res.error);
            router.refresh();
          }}
        >
          <RefreshCw aria-hidden /> Conferir catálogo agora
        </Button>
      ) : null}
      {canReprocess ? (
        <Button
          variant="outline"
          size="sm"
          loading={busy === "reprocess"}
          disabled={Boolean(busy) || pending === 0}
          onClick={async () => {
            setBusy("reprocess");
            const res = await reprocessErpChangesAction().catch(() => ({ ok: false as const, error: "A conexão caiu." }));
            setBusy(null);
            if (res.ok) toast.success(`${res.data.attempted} reenviada(s): ${res.data.applied} aplicada(s), ${res.data.failed} ainda pendente(s).`);
            else toast.error(res.error);
            router.refresh();
          }}
        >
          <RotateCw aria-hidden /> Reenviar pendentes agora
        </Button>
      ) : null}
    </div>
  );
  if (!test) return buttons;
  return (
    <div className="flex max-w-full flex-col items-stretch gap-2 sm:items-end">
      {buttons}
      <ConnectionResult test={test} />
    </div>
  );
}
