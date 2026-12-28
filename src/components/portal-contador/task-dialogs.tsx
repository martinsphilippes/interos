"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS, plain, type OfficeDepartment } from "@/domain/partners/office-clients";
import { MAX_STEPS, NO_ONE, onDemandDue } from "@/domain/partners/office-tasks";
import type { ChangeOutcome, TaskClient, TaskModel, TaskPerson } from "@/server/accountant-portal/tasks";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useRun, type PortalAction } from "./use-run";

/** Escolha de um cliente pela busca (serve para bases grandes, sem uma lista enorme). */
function ClientField({ clients, value, onChange }: { clients: readonly TaskClient[]; value: string; onChange: (id: string) => void }) {
  const [q, setQ] = React.useState("");
  const chosen = clients.find((c) => c.id === value);
  const text = plain(q);
  const found = text ? clients.filter((c) => plain(c.name).includes(text)).slice(0, 8) : [];
  if (chosen) {
    return (
      <div className="flex h-9 items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface-muted pl-3 pr-1 text-sm">
        <span className="min-w-0 truncate text-foreground">{chosen.name}</span>
        <Button type="button" size="icon" variant="ghost" className="size-7" onClick={() => onChange("")} aria-label="Trocar cliente">
          <X />
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <SearchInput id="nt-client" value={q} onChange={setQ} placeholder="Digite o nome" maxLength={100} />
      {text ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface text-sm">
          {found.map((c) => (
            <li key={c.id}>
              <button type="button" className="w-full px-3 py-2 text-left hover:bg-surface-hover" onClick={() => onChange(c.id)}>
                {c.name}
              </button>
            </li>
          ))}
          {found.length === 0 ? <li className="px-3 py-2 text-muted">Nenhum cliente com esse nome.</li> : null}
        </ul>
      ) : null}
    </div>
  );
}

export interface NewTaskProps {
  officeId: string;
  today: string;
  clients: readonly TaskClient[];
  people: readonly TaskPerson[];
  models: readonly TaskModel[];
  clientId?: string;
  create: PortalAction;
}

export function NewTaskButton(props: NewTaskProps) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus /> Nova tarefa
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">{open ? <NewTaskForm {...props} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function NewTaskForm({ officeId, today, clients, people, models, clientId, create, onClose }: NewTaskProps & { onClose: () => void }) {
  const [f, setF] = React.useState({ routineId: "", title: "", clientId: clients.some((c) => c.id === clientId) ? (clientId ?? "") : "", department: "fiscal" as OfficeDepartment, dueDate: "", assigneeId: "", steps: "", note: "" });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const model = models.find((m) => m.id === f.routineId);
  const { error, pending, run } = useRun(create, onClose);
  const pickModel = (id: string) => {
    const next = models.find((m) => m.id === id);
    // Troca o título só se a pessoa ainda não escreveu o dela.
    const title = !f.title || f.title === model?.name ? (next?.name ?? "") : f.title;
    set({ routineId: id, title, ...(next ? { department: next.department, dueDate: onDemandDue(next.due, today) } : {}) });
  };
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        const { steps, ...rest } = f;
        run({ officeId, ...rest, steps: model ? [] : steps.split("\n").map((s) => s.trim()).filter(Boolean) }, model ? "Processo iniciado" : "Tarefa criada");
      }}
    >
      <DialogHeader>
        <DialogTitle>Nova tarefa</DialogTitle>
        <DialogDescription>Para o que acontece uma vez. O que se repete vira rotina.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        {models.length ? (
          <FormField label="Modelo de processo" htmlFor="nt-model" className="sm:col-span-2" hint={model ? `Etapas: ${model.steps.join(" → ") || "nenhuma"}` : undefined}>
            <Select id="nt-model" value={f.routineId} onChange={(e) => pickModel(e.target.value)} options={[{ value: "", label: "Nenhum: tarefa avulsa" }, ...models.map((m) => ({ value: m.id, label: m.name }))]} />
          </FormField>
        ) : null}
        <FormField label="O que precisa ser feito" htmlFor="nt-title" required className="sm:col-span-2">
          <Input id="nt-title" value={f.title} onChange={(e) => set({ title: e.target.value })} required minLength={3} maxLength={160} />
        </FormField>
        <FormField label="Cliente" htmlFor="nt-client" hint={f.clientId ? undefined : "Deixe vazio se for do próprio escritório."}>
          <ClientField clients={clients} value={f.clientId} onChange={(id) => set({ clientId: id })} />
        </FormField>
        <FormField label="Prazo" htmlFor="nt-due" required>
          <DateInput id="nt-due" value={f.dueDate} onChange={(e) => set({ dueDate: e.target.value })} required />
        </FormField>
        <FormField label="Departamento" htmlFor="nt-department">
          <Select id="nt-department" value={f.department} onChange={(e) => set({ department: e.target.value as OfficeDepartment })} options={OFFICE_DEPARTMENTS.map((d) => ({ value: d, label: OFFICE_DEPARTMENT_LABELS[d] }))} />
        </FormField>
        <FormField label="Responsável" htmlFor="nt-assignee">
          <Select id="nt-assignee" value={f.assigneeId} onChange={(e) => set({ assigneeId: e.target.value })} options={[{ value: "", label: "Automático: quem cuida do cliente" }, ...people.map((p) => ({ value: p.id, label: p.name }))]} />
        </FormField>
        {model ? null : (
          <FormField label="Etapas" htmlFor="nt-steps" hint={`Uma por linha, até ${MAX_STEPS}. Opcional.`} className="sm:col-span-2">
            <Textarea id="nt-steps" value={f.steps} onChange={(e) => set({ steps: e.target.value })} rows={3} maxLength={3200} />
          </FormField>
        )}
        <FormField label="Anotação" htmlFor="nt-note" className="sm:col-span-2">
          <Textarea id="nt-note" value={f.note} onChange={(e) => set({ note: e.target.value })} rows={2} maxLength={2000} />
        </FormField>
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          {model ? "Iniciar processo" : "Criar tarefa"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export type BulkKind = "concluir" | "atribuir" | "prazo" | "dispensar";

const BULK: Record<BulkKind, { title: string; description: string; confirm: string }> = {
  concluir: { title: "Concluir as tarefas marcadas?", description: "As etapas que faltam também ficam como feitas.", confirm: "Concluir" },
  atribuir: { title: "Passar as tarefas marcadas", description: "Só estas tarefas mudam de responsável; as próximas seguem a rotina.", confirm: "Passar" },
  prazo: { title: "Mudar o prazo das tarefas marcadas", description: "As próximas continuam com o prazo da rotina.", confirm: "Mudar prazo" },
  dispensar: { title: "Dispensar as tarefas marcadas?", description: "Elas saem das pendências e ficam no histórico com o motivo.", confirm: "Dispensar" },
};

/** Mesma mudança em várias tarefas. As que não puderam mudar aparecem com o motivo. */
export function BulkDialog({ officeId, kind, ids, people, change, onClose }: { officeId: string; kind: BulkKind; ids: string[]; people: readonly TaskPerson[]; change: PortalAction<ChangeOutcome>; onClose: (changed: boolean) => void }) {
  const [text, setText] = React.useState("");
  const [value, setValue] = React.useState("");
  const [refused, setRefused] = React.useState<ChangeOutcome["refused"]>([]);
  const { error, pending, run } = useRun(change, (data) => (data.refused.length ? setRefused(data.refused) : onClose(true)));
  const payload = {
    concluir: { kind, note: text, completeSteps: true },
    atribuir: { kind, assigneeId: value === NO_ONE ? "" : value },
    prazo: { kind, dueDate: value },
    dispensar: { kind, reason: text },
  }[kind];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose(refused.length > 0)}>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run({ officeId, ids, change: payload }, ({ changed }) => (changed === 1 ? "1 tarefa alterada" : `${changed} tarefas alteradas`));
          }}
        >
          <DialogHeader>
            <DialogTitle>{BULK[kind].title}</DialogTitle>
            <DialogDescription>
              {ids.length === 1 ? "1 tarefa." : `${ids.length} tarefas.`} {BULK[kind].description}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3 py-3">
            {refused.length ? (
              <div role="alert" className="rounded-lg border border-warning bg-warning-soft px-3 py-2 text-sm text-warning-fg">
                <p className="font-medium">{refused.length === 1 ? "1 tarefa não mudou:" : `${refused.length} tarefas não mudaram:`}</p>
                <ul className="mt-1 list-disc pl-4">
                  {refused.slice(0, 10).map((r, i) => (
                    <li key={i}>
                      {r.title}: {r.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <>
                {kind === "atribuir" ? (
                  <FormField label="Para quem" htmlFor="bd-person" required>
                    <Select id="bd-person" value={value} onChange={(e) => setValue(e.target.value)} required placeholder="Escolha" options={[...people.map((p) => ({ value: p.id, label: p.name })), { value: NO_ONE, label: "Ninguém (sem responsável)" }]} />
                  </FormField>
                ) : null}
                {kind === "prazo" ? (
                  <FormField label="Novo prazo" htmlFor="bd-date" required>
                    <DateInput id="bd-date" value={value} onChange={(e) => setValue(e.target.value)} required />
                  </FormField>
                ) : null}
                {kind === "concluir" || kind === "dispensar" ? (
                  <FormField label={kind === "concluir" ? "Protocolo ou observação" : "Motivo"} htmlFor="bd-text" required={kind === "dispensar"} hint={kind === "concluir" ? "Opcional." : "Ex.: cliente sem movimento no mês."}>
                    <Input id="bd-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} required={kind === "dispensar"} minLength={kind === "dispensar" ? 3 : undefined} />
                  </FormField>
                ) : null}
              </>
            )}
            <FormError message={error} />
          </DialogBody>
          <DialogFooter>
            {refused.length ? (
              <Button type="button" onClick={() => onClose(true)}>
                Entendi
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={() => onClose(false)}>
                  Cancelar
                </Button>
                <Button type="submit" loading={pending}>
                  {BULK[kind].confirm}
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
