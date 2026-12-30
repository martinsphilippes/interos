"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, ChevronRight, Clock, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { RelativeTime } from "@/components/ui/relative-time";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { plural } from "@/lib/format";
import { setAutomationRuleActive } from "@/server/automations/actions";
import type { RuleListItem } from "@/server/automations/queries";

function ActiveSwitch({ rule, canToggle }: { rule: RuleListItem; canToggle: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [active, setActive] = useState(rule.active);
  const toggle = (next: boolean) => {
    setActive(next);
    startTransition(async () => {
      const result = await setAutomationRuleActive({ id: rule.id, active: next });
      if (!result.ok) {
        setActive(!next);
        toast.error(result.error);
        return;
      }
      toast.success(next ? `Automação "${rule.name}" ativada` : `Automação "${rule.name}" desativada`);
      router.refresh();
    });
  };
  return <Switch checked={active} disabled={pending || !canToggle} onCheckedChange={toggle} aria-label={active ? "Desativar automação" : "Ativar automação"} />;
}

/** Condições/ações por extenso: quebram a linha (caminhos longos em qualquer ponto) em vez de sumir nas reticências. */
function Summary({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <span className="text-muted">{empty}</span>;
  return (
    <ul className="flex flex-col gap-0.5">
      {items.slice(0, 3).map((item, i) => (
        <li key={i} className="[overflow-wrap:anywhere]" title={item}>
          {item}
        </li>
      ))}
      {items.length > 3 ? <li className="text-muted">+{items.length - 3}</li> : null}
    </ul>
  );
}

/** Execuções da regra. `inline`: numa linha só (dentro da célula da regra, quando a coluna Execuções está escondida). */
function RunInfo({ rule, inline }: { rule: RuleListItem; inline?: boolean }) {
  return (
    <div className={inline ? "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" : "flex flex-col gap-1 text-xs"}>
      <span className="whitespace-nowrap tabular-nums">{plural(rule.runCount, "execução", "execuções")}</span>
      <span className="whitespace-nowrap text-muted">{rule.lastRunAt ? <RelativeTime value={rule.lastRunAt} /> : "nunca executada"}</span>
      {rule.recentErrors > 0 ? (
        <Badge variant="danger" size="sm" title={rule.lastError}>
          <AlertTriangle /> {plural(rule.recentErrors, "erro")} em 7 dias
        </Badge>
      ) : null}
    </div>
  );
}

function TriggerBadge({ rule }: { rule: RuleListItem }) {
  return (
    <Badge variant={rule.triggerKind === "agendado" ? "info" : "brand"} size="sm">
      {rule.triggerKind === "agendado" ? "Agendado" : "Evento"}
    </Badge>
  );
}

/** Lista de regras: cards no celular, tabela a partir de md. Ativar/desativar direto na lista. */
/** `canToggle` (admin.automacoes.ativar) e `canCreate` (admin.automacoes.criar) vêm do servidor; só escondem/desabilitam. */
export function RulesList({ rules, canToggle = true, canCreate = true }: { rules: RuleListItem[]; canToggle?: boolean; canCreate?: boolean }) {
  if (rules.length === 0) {
    return (
      <EmptyState
        icon={<Zap />}
        title="Nenhuma automação cadastrada"
        description="Crie uma regra com gatilho, condições e ações. O seed traz 5 regras de exemplo (npm run seed)."
        action={
          canCreate ? (
            <Button asChild>
              <Link href="/admin/automacoes/nova">Nova automação</Link>
            </Button>
          ) : undefined
        }
      />
    );
  }
  return (
    <>
      <ul className="flex flex-col gap-2 md:hidden">
        {rules.map((rule) => (
          <li key={rule.id} className="rounded-lg border border-border bg-surface p-3 shadow-card">
            <div className="flex items-start justify-between gap-3">
              <Link href={`/admin/automacoes/${rule.id}`} className="flex min-h-[44px] min-w-0 flex-1 flex-col justify-center">
                <span className="text-sm font-medium [overflow-wrap:anywhere]">{rule.name}</span>
                <span className="flex items-center gap-1 text-xs text-muted">
                  {rule.triggerKind === "agendado" ? <Clock className="size-3" /> : <Zap className="size-3" />}
                  {rule.triggerLabel}
                </span>
              </Link>
              <div className="flex min-h-[44px] items-center">
                <ActiveSwitch rule={rule} canToggle={canToggle} />
              </div>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div className="min-w-0">
                <p className="label-caps mb-0.5">Condições</p>
                <Summary items={rule.conditions} empty="Sempre" />
              </div>
              <div className="min-w-0">
                <p className="label-caps mb-0.5">Ações</p>
                <Summary items={rule.actions} empty={rule.triggerKind === "agendado" ? "Varredura nativa" : "Nenhuma"} />
              </div>
            </div>
            <div className="mt-2 border-t border-border pt-2">
              <RunInfo rule={rule} />
            </div>
          </li>
        ))}
      </ul>
      {/*
        Colunas por largura: iPad em pé mostra Regra, Ações, Ativa e o atalho; o iPad deitado soma Condições; Gatilho e
        Execuções só no computador. O que sai da tabela vai em linhas menores dentro da célula da regra.
      */}
      <div className="hidden rounded-lg border border-border bg-surface shadow-card md:block">
        <Table stickyEnd className="min-w-0">
          <TableHeader>
            <TableRow>
              <TableHead>Regra</TableHead>
              <TableHead className="hidden xl:table-cell">Gatilho</TableHead>
              <TableHead className="hidden lg:table-cell">Condições</TableHead>
              <TableHead>Ações</TableHead>
              <TableHead className="hidden xl:table-cell">Execuções</TableHead>
              <TableHead>Ativa</TableHead>
              <TableHead sticky="end">
                <span className="sr-only">Abrir</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rules.map((rule) => (
              <TableRow key={rule.id}>
                <TableCell className="min-w-[200px] max-w-[260px] align-top">
                  <Link href={`/admin/automacoes/${rule.id}`} className="font-medium hover:underline">
                    {rule.name}
                  </Link>
                  {rule.description ? <p className="mt-0.5 line-clamp-2 text-xs text-muted">{rule.description}</p> : null}
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted xl:hidden">
                    <TriggerBadge rule={rule} />
                    {rule.triggerLabel.replace(/^Evento /, "")}
                  </p>
                  {/* iPad em pé: a coluna Condições só aparece a partir do iPad deitado. */}
                  <div className="mt-1.5 text-xs lg:hidden">
                    <p className="label-caps mb-0.5">Condições</p>
                    <Summary items={rule.conditions} empty="Sempre" />
                  </div>
                  <div className="mt-1.5 xl:hidden">
                    <RunInfo rule={rule} inline />
                  </div>
                </TableCell>
                <TableCell className="hidden max-w-[200px] align-top text-xs xl:table-cell">
                  <TriggerBadge rule={rule} />
                  <p className="mt-1 break-words text-muted">{rule.triggerLabel.replace(/^Evento /, "")}</p>
                </TableCell>
                <TableCell className="hidden max-w-[220px] align-top text-xs lg:table-cell">
                  <Summary items={rule.conditions} empty="Sempre" />
                </TableCell>
                <TableCell className="max-w-[240px] align-top text-xs">
                  <Summary items={rule.actions} empty={rule.triggerKind === "agendado" ? "Varredura nativa" : "Nenhuma"} />
                </TableCell>
                <TableCell className="hidden align-top xl:table-cell">
                  <RunInfo rule={rule} />
                </TableCell>
                <TableCell className="align-top">
                  <ActiveSwitch rule={rule} canToggle={canToggle} />
                </TableCell>
                <TableCell sticky="end" className="align-top">
                  <Link href={`/admin/automacoes/${rule.id}`} aria-label={`Editar ${rule.name}`} className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface-hover">
                    <ChevronRight className="size-4" />
                  </Link>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
