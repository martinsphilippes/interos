"use client";

import * as React from "react";
import { Ban, Check, RotateCcw } from "lucide-react";
import { OFFICE_DEPARTMENT_LABELS } from "@/domain/partners/office-clients";
import { NO_ONE, brDate, competenceLabel, dueText, missedGoal, pendingSteps, type TaskRow } from "@/domain/partners/office-tasks";
import type { ChangeOutcome, TaskPerson } from "@/server/accountant-portal/tasks";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateInput } from "@/components/ui/date-input";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TaskFiles, type TaskFilesAccess } from "./task-files";
import { dueVariant } from "./task-views";
import { useRun, type PortalAction } from "./use-run";

export interface TaskDrawerProps {
  officeId: string;
  today: string;
  task: TaskRow | null;
  people: readonly TaskPerson[];
  /** Sem ela (quem só consulta), a gaveta é de leitura. */
  change?: PortalAction<ChangeOutcome>;
  /** Passar também as próximas tarefas do departamento neste cliente (só o responsável do escritório). */
  setOwners?: PortalAction<{ changed: number }>;
  /** Arquivos da tarefa, para quem usa o DriveInter. */
  files?: TaskFilesAccess;
  onClose: () => void;
}

export function TaskDrawer({ task, onClose, ...props }: TaskDrawerProps) {
  return (
    <Drawer open={Boolean(task)} onOpenChange={(o) => !o && onClose()}>
      <DrawerContent>{task ? <TaskDetail key={task.id} task={task} onClose={onClose} {...props} /> : null}</DrawerContent>
    </Drawer>
  );
}

function TaskDetail({ officeId, today, task, people, change, setOwners, files, onClose }: Omit<TaskDrawerProps, "task"> & { task: TaskRow }) {
  const [closing, setClosing] = React.useState<"concluir" | "dispensar">("concluir");
  const [closeNote, setCloseNote] = React.useState("");
  // Só o que a pessoa está mudando: o resto acompanha a tarefa quando os dados recarregam.
  const [draft, setDraft] = React.useState<{ note?: string; dueDate?: string; person?: string }>({});
  const [forward, setForward] = React.useState(false);
  const note = draft.note ?? task.note ?? "";
  const dueDate = draft.dueDate ?? task.dueDate;
  const person = draft.person ?? task.assigneeId ?? NO_ONE;
  const saved = (field: keyof typeof draft) => () => setDraft((d) => ({ ...d, [field]: undefined }));
  const { error, pending, run } = useRun(change, () => undefined);
  const owners = useRun(setOwners, () => undefined);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const editable = Boolean(change) && task.open;
  const missing = pendingSteps(task).length;
  const apply = (payload: Record<string, unknown>, message: string, then?: () => void) => run({ officeId, ids: [task.id], change: payload }, message, then);
  const passOn = () => {
    apply({ kind: "atribuir", assigneeId: person === NO_ONE ? "" : person }, person === NO_ONE ? "Tarefa sem responsável" : `Tarefa com ${names.get(person)}`, saved("person"));
    if (forward && task.clientId && person !== NO_ONE) owners.run({ officeId, department: task.department, personId: person, add: [task.clientId], drop: [] }, `Próximas tarefas com ${names.get(person)}`);
  };

  return (
    <>
      <DrawerHeader>
        <DrawerTitle>{task.title}</DrawerTitle>
        <DrawerDescription>{[task.clientName ?? "Do escritório", competenceLabel(task.competence), OFFICE_DEPARTMENT_LABELS[task.department]].filter(Boolean).join(" · ")}</DrawerDescription>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <Badge size="sm" variant={dueVariant(task, today)}>
            {dueText(task, today)}
          </Badge>
          {task.open && task.goalDate !== task.dueDate ? (
            <Badge size="sm" variant={missedGoal(task, today) ? "warning" : "outline"}>
              Meta: {brDate(task.goalDate)}
            </Badge>
          ) : null}
        </div>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-6">
        {!task.open ? (
          <p className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-foreground">
            {dueText(task, today)}
            {task.closedByName ? ` por ${task.closedByName}` : ""}.{task.closeNote ? ` ${task.status === "dispensada" ? "Motivo" : "Protocolo ou observação"}: ${task.closeNote}` : ""}
          </p>
        ) : null}
        <FormError message={error ?? owners.error} />

        {task.steps.length ? (
          <section aria-labelledby="td-steps">
            <h3 id="td-steps" className="mb-2 text-sm font-semibold text-foreground">
              Etapas ({task.steps.length - missing} de {task.steps.length})
            </h3>
            <ul className="flex flex-col gap-1 md:gap-3">
              {task.steps.map((s) => (
                <li key={s.id}>
                  <Checkbox
                    checked={Boolean(s.doneAt)}
                    disabled={!editable || pending}
                    onCheckedChange={(on) => apply({ kind: "etapa", stepId: s.id, done: on === true }, on === true ? (missing === 1 ? "Tarefa concluída" : "Etapa feita") : "Etapa reaberta")}
                    label={s.label}
                    description={s.doneAt ? `${s.doneByName ?? "Feita"} · ${formatDateTime(s.doneAt)}` : s.assigneeId ? `Com ${names.get(s.assigneeId) ?? "quem saiu do escritório"}` : undefined}
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <FormField label="Responsável" htmlFor="td-person">
              <Select
                id="td-person"
                value={person}
                disabled={!editable || pending}
                onChange={(e) => setDraft((d) => ({ ...d, person: e.target.value }))}
                options={[...(person !== NO_ONE && !names.has(person) ? [{ value: person, label: "Quem saiu do escritório" }] : []), ...people.map((p) => ({ value: p.id, label: p.name })), { value: NO_ONE, label: "Sem responsável" }]}
              />
            </FormField>
            {editable && person !== (task.assigneeId ?? NO_ONE) ? (
              <>
                {setOwners && task.clientId && person !== NO_ONE ? <Checkbox checked={forward} onCheckedChange={(on) => setForward(on === true)} label={`Passar também as próximas (${OFFICE_DEPARTMENT_LABELS[task.department]}) deste cliente`} /> : null}
                <Button size="sm" variant="outline" className="self-start" loading={pending || owners.pending} onClick={passOn}>
                  Passar a tarefa
                </Button>
              </>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <FormField label="Prazo" htmlFor="td-due">
              <DateInput id="td-due" value={dueDate} disabled={!editable || pending} onChange={(e) => setDraft((d) => ({ ...d, dueDate: e.target.value }))} />
            </FormField>
            {editable && dueDate && dueDate !== task.dueDate ? (
              <Button size="sm" variant="outline" className="self-start" loading={pending} onClick={() => apply({ kind: "prazo", dueDate }, "Prazo alterado", saved("dueDate"))}>
                Mudar o prazo só desta
              </Button>
            ) : null}
          </div>
        </section>

        {files ? <TaskFiles officeId={officeId} today={today} task={task} {...files} /> : null}

        {change || task.note ? (
          <section className="flex flex-col gap-2">
            <FormField label="Anotação" htmlFor="td-note">
              <Textarea id="td-note" value={note} readOnly={!change} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} rows={3} maxLength={2000} />
            </FormField>
            {change && note.trim() !== (task.note ?? "") ? (
              <Button size="sm" variant="outline" className="self-start" loading={pending} onClick={() => apply({ kind: "anotar", note }, "Anotação salva", saved("note"))}>
                Salvar anotação
              </Button>
        ) : null}
        </section>
        ) : null}

        {task.reference ? <p className="text-xs text-muted">{task.reference}</p> : null}

        {task.log.length ? (
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-foreground">Histórico</summary>
            <ol className="mt-2 flex flex-col gap-2 text-sm">
              {[...task.log].reverse().map((l, i) => (
                <li key={i}>
                  <span className="text-foreground">{l.text}</span>
                  <span className="block text-xs text-muted">
                    {l.byName} · {formatDateTime(l.at)}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        ) : null}
      </DrawerBody>
      {change ? (
        <DrawerFooter className="sm:flex-col">
          {task.open ? (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                apply(closing === "concluir" ? { kind: "concluir", note: closeNote, completeSteps: true } : { kind: "dispensar", reason: closeNote }, closing === "concluir" ? "Tarefa concluída" : "Tarefa dispensada", onClose);
              }}
            >
              <FormField
                label={closing === "concluir" ? "Protocolo ou observação" : "Por que não precisa ser feita?"}
                htmlFor="td-close"
                required={closing === "dispensar"}
                hint={closing === "concluir" && missing ? `Ao concluir, ${missing === 1 ? "a etapa que falta fica como feita" : `as ${missing} etapas que faltam ficam como feitas`}.` : undefined}
              >
                <Input id="td-close" value={closeNote} onChange={(e) => setCloseNote(e.target.value)} maxLength={500} required={closing === "dispensar"} minLength={closing === "dispensar" ? 3 : undefined} placeholder={closing === "concluir" ? "Opcional" : "Ex.: cliente sem movimento no mês"} />
              </FormField>
              <div className="flex flex-wrap justify-end gap-2">
                {closing === "concluir" ? (
                  <>
                    {task.status === "a_fazer" ? (
                      <Button type="button" variant="outline" disabled={pending} onClick={() => apply({ kind: "iniciar" }, "Tarefa em andamento")}>
                        Começar
                      </Button>
                    ) : null}
                    <Button type="button" variant="outline" disabled={pending} onClick={() => setClosing("dispensar")}>
                      <Ban /> Dispensar
                    </Button>
                    <Button type="submit" loading={pending}>
                      <Check /> Concluir
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" variant="outline" disabled={pending} onClick={() => setClosing("concluir")}>
                      Voltar
                    </Button>
                    <Button type="submit" loading={pending}>
                      Dispensar a tarefa
                    </Button>
                  </>
                )}
              </div>
            </form>
          ) : (
            <div className="flex justify-end gap-2">
              <Button variant="outline" loading={pending} onClick={() => apply({ kind: "reabrir" }, "Tarefa reaberta")}>
                <RotateCcw /> Reabrir
              </Button>
              <Button onClick={onClose}>Fechar</Button>
            </div>
          )}
        </DrawerFooter>
      ) : null}
    </>
  );
}
