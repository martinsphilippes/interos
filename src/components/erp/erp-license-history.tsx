"use client";

import * as React from "react";
import { ScrollText } from "lucide-react";
import { ERP_CHANGE_STATUS_LABELS } from "@/domain/erp/types";
import { ERP_HISTORY_CHECK_LABELS, erpHistorySourceLabel, erpHistoryStatusLabel, type ErpHistoryCheck, type ErpHistoryCheckRow, type ErpHistoryCheckSummary } from "@/domain/erp/license-history";
import { formatDate } from "@/lib/format";
import { loadErpLicenseHistoryAction } from "@/server/erp/actions";
import type { ErpLicenseHistoryView } from "@/server/erp/license-history";
import { CopyButton } from "@/components/portal/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { BadgeVariant } from "./erp-format";

const CHECK_BADGE: Record<ErpHistoryCheck, BadgeVariant> = {
  confere: "success",
  aviso_recebido: "success",
  diverge: "danger",
  so_no_erp: "warning",
  so_no_interos: "warning",
  aviso_nao_recebido: "warning",
};

const when = (iso: string | null) => (iso ? formatDate(iso, "dd/MM/yyyy HH:mm:ss") : "—");

function summaryLine(s: ErpHistoryCheckSummary): string {
  const parts = [`${s.snapshots} versão(ões) no ERP: ${s.confere} confere(m)`];
  if (s.diverge) parts[0] += `, ${s.diverge} diverge(m)`;
  if (s.soNoErp) parts[0] += `, ${s.soNoErp} só no ERP`;
  if (s.soNoInteros) parts.push(`${s.soNoInteros} envio(s) do INTEROS sem linha no ERP`);
  parts.push(`${s.transitions} transição(ões), ${s.avisosRecebidos} com o aviso recebido`);
  return parts.join(" · ");
}

function title(r: ErpHistoryCheckRow): string {
  if (r.kind === "transition") return `Transição na data (versão ${r.licenseVersion ?? "—"})`;
  if (r.kind === "interos") return `Envio do INTEROS, versão ${r.licenseVersion ?? "—"}`;
  return `Versão ${r.licenseVersion ?? "—"}`;
}

function Row({ r }: { r: ErpHistoryCheckRow }) {
  return (
    <li className="flex flex-col gap-1 px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={CHECK_BADGE[r.check]} size="sm">
          {ERP_HISTORY_CHECK_LABELS[r.check]}
        </Badge>
        <span className="text-sm font-medium">{title(r)}</span>
        {r.kind !== "interos" ? (
          <span className="text-muted">
            {erpHistoryStatusLabel(r.erpStatus)} ({erpHistorySourceLabel(r.source)})
          </span>
        ) : null}
        <span className="ml-auto font-mono text-muted">{when(r.at)}</span>
      </div>
      {r.eventId ? (
        <p className="break-all text-muted">
          Event-Id <span className="font-mono">{r.eventId}</span>
          {r.interosStatus ? ` · no INTEROS: ${ERP_CHANGE_STATUS_LABELS[r.interosStatus]}` : ""}
        </p>
      ) : null}
      {r.detail ? <p>{r.detail}</p> : null}
      {r.kind === "transition" && r.receivedAt ? <p className="text-muted">Aviso recebido pelo INTEROS em {when(r.receivedAt)}</p> : null}
    </li>
  );
}

/** Histórico de licença da empresa no ERP, lido sob demanda e conferido com o que o INTEROS enviou. */
export function ErpLicenseHistoryPanel({ clientId }: { clientId: string }) {
  const [view, setView] = React.useState<ErpLicenseHistoryView | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    const res = await loadErpLicenseHistoryAction({ clientId }).catch(() => ({ ok: false as const, error: "A conexão caiu. Tente de novo." }));
    setLoading(false);
    if (res.ok) setView(res.data);
    else setError(res.error);
  };

  const s = view?.summary ?? null;
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4" aria-label="Histórico de licença no ERP">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ScrollText className="size-4 text-muted" aria-hidden />
            Histórico de licença no ERP
          </h3>
          <p className="mt-1 text-xs text-muted">
            O que o ERP registrou para esta empresa: cada versão recebida, conferida pelo Event-Id com o envio do INTEROS, e as mudanças automáticas na data (fim de
            teste, agendamento), com o aviso que chegou aqui. Ler também aplica no ERP o que já venceu, como abrir a aba.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {view?.text ? <CopyButton value={view.text} label="Copiar lista" className="h-9" /> : null}
          <Button variant="outline" size="md" onClick={load} loading={loading}>
            {view ? "Ler de novo" : "Ler no ERP"}
          </Button>
        </div>
      </div>
      {error ? (
        <p className="text-xs text-danger-fg" role="alert">
          {error}
        </p>
      ) : null}
      {view?.state === "sem_integracao" ? <p className="text-xs text-muted">A integração de licenças com o ERP não está configurada neste ambiente.</p> : null}
      {view?.state === "sem_vinculo" ? <p className="text-xs text-muted">Este cliente não está vinculado a uma empresa do ERP neste ambiente.</p> : null}
      {view?.state === "erro" ? (
        <p className="text-xs text-danger-fg" role="alert">
          {view.error}
        </p>
      ) : null}
      {view?.state === "ok" && s ? (
        <>
          <p className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={s.ok ? "success" : "warning"} size="sm">
              {s.ok ? "Tudo confere" : "Pede atenção"}
            </Badge>
            <span>{summaryLine(s)}</span>
            <span className="text-muted">· lido em {when(view.readAt)}</span>
          </p>
          {view.rows.length ? (
            <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border" aria-label="Linhas do histórico de licença no ERP">
              {view.rows.map((r, i) => (
                <Row key={`${r.kind}-${r.eventId ?? r.at ?? ""}-${i}`} r={r} />
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">O ERP não tem versões registradas para esta empresa, e o INTEROS não enviou nenhuma.</p>
          )}
        </>
      ) : null}
    </section>
  );
}
