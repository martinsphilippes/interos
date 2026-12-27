"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check, CircleUserRound } from "lucide-react";
import { OFFICE_DEPARTMENT_LABELS } from "@/domain/partners/office-clients";
import { competenceLabel, dueText, missedGoal, pendingSteps, type TaskRow } from "@/domain/partners/office-tasks";
import type { ChangeOutcome, TaskPerson } from "@/server/accountant-portal/tasks";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { toast } from "@/components/ui/toast";
import { BulkDialog, type BulkKind } from "./task-dialogs";
import { TaskDrawer } from "./task-drawer";
import type { TaskFilesAccess } from "./task-files";
import { dueVariant } from "./task-views";
import type { PortalAction } from "./use-run";

/** Busca por tarefa ou cliente, na URL. */
export function TaskSearch({ value }: { value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const search = (q: string) => {
    const next = new URLSearchParams(params.toString());
    if (q.trim()) next.set("q", q.trim());
    else next.delete("q");
    next.delete("pagina");
    router.replace(`${pathname}?${next}`, { scroll: false });
  };
  return <SearchInput value={value} onChange={search} debounceMs={350} placeholder="Buscar tarefa ou cliente" aria-label="Buscar tarefa ou cliente" maxLength={100} className="sm:w-64" />;
}

export interface TaskListProps {
  officeId: string;
  today: string;
  rows: readonly TaskRow[];
  total: number;
  page: number;
  pageSize: number;
  people: readonly TaskPerson[];
  change?: PortalAction<ChangeOutcome>;
  setOwners?: PortalAction<{ changed: number }>;
  files?: TaskFilesAccess;
}

/**
 * Lista de tarefas: um clique faz a próxima etapa (ou conclui), o nome abre os detalhes e a caixa marca várias para mudar
 * de uma vez.
 */
export function TaskList({ officeId, today, rows, total, page, pageSize, people, change, setOwners, files }: TaskListProps) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [marked, setMarked] = React.useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = React.useState<BulkKind | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [, start] = React.useTransition();
  const names = new Map(people.map((p) => [p.id, p.name]));
  const open = rows.filter((t) => t.open);
  // Só vale o que ainda está na tela e aberto.
  const selected = open.filter((t) => marked.has(t.id)).map((t) => t.id);

  const send = (id: string, payload: Record<string, unknown>, onDone: (outcome: ChangeOutcome) => void) => {
    if (!change) return;
    setBusy(id);
    start(async () => {
      const result = await change({ officeId, ids: [id], change: payload });
      setBusy(null);
      if (!result.ok) return void toast.error(result.error);
      onDone(result.data);
      router.refresh();
    });
  };
  /** Próxima etapa ou, sem etapas, a tarefa inteira. */
  const advance = (t: TaskRow) => {
    const [next, ...others] = pendingSteps(t);
    // Um aviso por tarefa: o "Desfazer" na tela é sempre o do último clique nela.
    const id = `tarefa-${t.id}`;
    const action = { label: "Desfazer", onClick: () => send(t.id, { kind: "desfazer" }, () => toast.success("Desfeito", { id, description: undefined, action: undefined })) };
    send(t.id, next ? { kind: "etapa", stepId: next.id, done: true } : { kind: "concluir" }, () =>
      next && others.length ? toast.success("Etapa feita", { id, action, description: `Agora: ${others[0].label}` }) : toast.success("Tarefa concluída", { id, action, description: undefined }),
    );
  };
  const goTo = (next: number) => {
    const query = new URLSearchParams(params.toString());
    if (next > 1) query.set("pagina", String(next));
    else query.delete("pagina");
    router.push(`${pathname}?${query}`);
  };

  return (
    <>
      {change && open.length > 1 ? (
        <div className="mb-2 px-3">
          <Checkbox
            checked={selected.length === 0 ? false : selected.length === open.length ? true : "indeterminate"}
            onCheckedChange={(on) => setMarked(on === true ? new Set(open.map((t) => t.id)) : new Set())}
            label={`Marcar as ${open.length} em aberto desta página`}
          />
        </div>
      ) : null}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {rows.map((t) => {
          const [next] = pendingSteps(t);
          const done = t.steps.filter((s) => s.doneAt).length;
          const holderName = t.holderId ? names.get(t.holderId) : undefined;
          return (
            <li key={t.id} className="flex gap-3 p-3">
              {change ? (
                <Checkbox
                  className="mt-1"
                  checked={marked.has(t.id) && t.open}
                  disabled={!t.open}
                  aria-label={`Marcar ${t.title}${t.clientName ? ` de ${t.clientName}` : ""}`}
                  onCheckedChange={(on) =>
                    setMarked((m) => {
                      const copy = new Set(m);
                      copy[on === true ? "add" : "delete"](t.id);
                      return copy;
                    })
                  }
                />
              ) : null}
              <div className="flex min-w-0 flex-1 flex-col gap-2 md:flex-row md:items-center md:gap-4">
                <button type="button" onClick={() => setOpenId(t.id)} className="group min-w-0 flex-1 text-left">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`font-medium group-hover:text-brand-fg group-hover:underline ${t.open ? "text-foreground" : "text-muted"}`}>{t.title}</span>
                    {t.competence ? <span className="text-sm text-muted">{competenceLabel(t.competence)}</span> : null}
                    {t.status === "em_andamento" ? (
                      <Badge size="sm" variant="info">
                        Em andamento
                      </Badge>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block text-sm text-muted">
                    {t.clientName ?? "Do escritório"} · {OFFICE_DEPARTMENT_LABELS[t.department]}
                    {t.steps.length ? ` · ${done} de ${t.steps.length} etapas` : ""}
                  </span>
                </button>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 md:justify-end">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Badge size="sm" variant={dueVariant(t, today)}>
                      {dueText(t, today)}
                    </Badge>
                    {missedGoal(t, today) ? (
                      <Badge size="sm" variant="warning">
                        Passou da meta
                      </Badge>
                    ) : null}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted md:w-36" title={holderName ?? "Sem responsável"}>
                    {holderName ? <Avatar name={holderName} size="xs" /> : <CircleUserRound className="size-5 shrink-0" aria-hidden />}
                    <span className="truncate">{holderName?.split(" ")[0] ?? "Sem responsável"}</span>
                  </span>
                  {change && t.open ? (
                    <Button size="sm" variant="outline" className="max-w-full md:w-52 md:justify-start" loading={busy === t.id} disabled={busy !== null} onClick={() => advance(t)} title={next?.label}>
                      {busy === t.id ? null : <Check />}
                      <span className="truncate">{next ? next.label : "Concluir"}</span>
                    </Button>
                  ) : change && open.length ? (
                    // Guarda a coluna do botão para os responsáveis ficarem alinhados.
                    <span className="hidden md:block md:w-52" aria-hidden />
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {total > pageSize ? <Pagination page={page} pageSize={pageSize} total={total} onPageChange={goTo} className="mt-3" /> : null}

      {change && selected.length ? (
        <div role="region" aria-label="Tarefas marcadas" className="sticky bottom-3 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border-strong bg-card-elevated p-3 shadow-drawer">
          <span className="mr-auto text-sm font-medium text-foreground">{selected.length === 1 ? "1 marcada" : `${selected.length} marcadas`}</span>
          <Button size="sm" onClick={() => setBulk("concluir")}>
            Concluir
          </Button>
          <Button size="sm" variant="outline" onClick={() => setBulk("atribuir")}>
            Passar
          </Button>
          <Button size="sm" variant="outline" onClick={() => setBulk("prazo")}>
            Prazo
          </Button>
          <Button size="sm" variant="outline" onClick={() => setBulk("dispensar")}>
            Dispensar
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMarked(new Set())}>
            Limpar
          </Button>
        </div>
      ) : null}
      {bulk && change ? (
        <BulkDialog
          officeId={officeId}
          kind={bulk}
          ids={selected}
          people={people}
          change={change}
          onClose={(changed) => {
            setBulk(null);
            if (changed) setMarked(new Set());
          }}
        />
      ) : null}
      <TaskDrawer officeId={officeId} today={today} task={rows.find((t) => t.id === openId) ?? null} people={people} change={change} setOwners={setOwners} files={files} onClose={() => setOpenId(null)} />
    </>
  );
}
