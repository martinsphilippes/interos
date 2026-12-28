"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS, type OfficeDepartment } from "@/domain/partners/office-clients";
import {
  AUDIENCE_MODES,
  MAX_STEPS,
  ROUTINE_RECURRENCES,
  ROUTINE_RECURRENCE_LABELS,
  audienceOf,
  brDate,
  competenceLabel,
  nextOccurrences,
  routineProblem,
  type DueAdjust,
  type OfficeRoutine,
  type RoutineDue,
  type RoutineInput,
  type RoutineRecurrence,
  type RoutineStep,
} from "@/domain/partners/office-tasks";
import type { RoutineClient, TaskPerson, TaskSync } from "@/server/accountant-portal/tasks";
import { Button } from "@/components/ui/button";
import { DrawerBody, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ADJUST_LABELS, AudienceFields, DueFields, dueFor, enteringText, numberOf, optionsOf } from "./rule-fields";
import { useRun, type PortalAction } from "./use-run";

const EMPTY: RoutineInput = {
  name: "",
  department: "fiscal",
  recurrence: "mensal",
  due: { kind: "dia", day: 20, adjust: "postergar", monthsAfter: 1 },
  goalDays: 2,
  audience: { mode: "filtro", regimes: [], tags: [], clientIds: [] },
  steps: [],
};

/** "84 tarefas criadas, 3 atualizadas e 2 retiradas" (só o que houve). */
export function syncText({ created, updated, removed }: TaskSync): string {
  const parts = [created ? `${created} ${created === 1 ? "tarefa criada" : "tarefas criadas"}` : "", updated ? `${updated} ${updated === 1 ? "atualizada" : "atualizadas"}` : "", removed ? `${removed} ${removed === 1 ? "retirada" : "retiradas"}` : ""].filter(Boolean);
  return parts.length ? `: ${parts.join(", ").replace(/, ([^,]*)$/, " e $1")}` : "";
}

export function RoutineForm({ officeId, today, routine, clients, tags, people, save, onClose }: { officeId: string; today: string; routine?: OfficeRoutine; clients: readonly RoutineClient[]; tags: readonly string[]; people: readonly TaskPerson[]; save: PortalAction<TaskSync>; onClose: () => void }) {
  const [r, setR] = React.useState<RoutineInput>(() => {
    if (!routine) return EMPTY;
    const { name, department, recurrence, due, goalDays, startCompetence, audience, assigneeId, steps, reference } = routine;
    return { name, department, recurrence, due, goalDays, startCompetence, audience, assigneeId, steps, reference };
  });
  const [touched, setTouched] = React.useState(false);
  const { error, pending, run } = useRun(save, onClose);
  const set = (patch: Partial<RoutineInput>) => setR((x) => ({ ...x, ...patch }));
  const setDue = (patch: Partial<RoutineDue>) => setR((x) => ({ ...x, due: { ...x.due, ...patch } }));
  const setAudience = (patch: Partial<RoutineInput["audience"]>) => setR((x) => ({ ...x, audience: { ...x.audience, ...patch } }));
  const setSteps = (change: (steps: RoutineStep[]) => RoutineStep[]) => setR((x) => ({ ...x, steps: change(x.steps) }));
  const onDemand = r.recurrence === "sob_demanda";
  const problem = routineProblem(r);
  const entering = audienceOf(r.audience, clients);
  const next = problem ? [] : nextOccurrences(r, today, 3);
  const personOptions = (empty: string, current?: string) => [{ value: "", label: empty }, ...(current && !people.some((p) => p.id === current) ? [{ value: current, label: "Quem saiu do escritório" }] : []), ...people.map((p) => ({ value: p.id, label: p.name }))];
  const move = (i: number, by: -1 | 1) =>
    setSteps((steps) => {
      const copy = [...steps];
      [copy[i], copy[i + by]] = [copy[i + by], copy[i]];
      return copy;
    });

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (!problem) run({ officeId, id: routine?.id, routine: r }, (data) => `Rotina salva${syncText(data)}`);
      }}
    >
      <DrawerHeader>
        <DrawerTitle>{routine ? "Editar rotina" : "Nova rotina"}</DrawerTitle>
        <DrawerDescription>{routine ? "A mudança vale para as tarefas que ninguém começou." : "O que se repete, ou um processo com etapas para iniciar quando precisar."}</DrawerDescription>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-6">
        <section className="grid gap-4 sm:grid-cols-2">
          <FormField label="Nome" htmlFor="rf-name" required className="sm:col-span-2">
            <Input id="rf-name" value={r.name} onChange={(e) => set({ name: e.target.value })} required minLength={3} maxLength={120} placeholder="Ex.: ISS de Juazeiro do Norte" />
          </FormField>
          <FormField label="Departamento" htmlFor="rf-department">
            <Select id="rf-department" value={r.department} onChange={(e) => set({ department: e.target.value as OfficeDepartment })} options={optionsOf(OFFICE_DEPARTMENT_LABELS, OFFICE_DEPARTMENTS)} />
          </FormField>
          <FormField label="Quando acontece" htmlFor="rf-recurrence" hint={routine ? "Não muda depois de criada." : undefined}>
            <Select id="rf-recurrence" value={r.recurrence} disabled={Boolean(routine)} onChange={(e) => set({ recurrence: e.target.value as RoutineRecurrence, due: dueFor(e.target.value as RoutineRecurrence, r.due) })} options={optionsOf(ROUTINE_RECURRENCE_LABELS, ROUTINE_RECURRENCES)} />
          </FormField>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="text-sm font-semibold text-foreground">Prazo</h3>
          {onDemand ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Terminar em quantos dias" htmlFor="rf-day" required>
                <Input id="rf-day" type="number" min={0} max={365} value={r.due.day ?? ""} onChange={(e) => setDue({ day: numberOf(e.target.value) })} required />
              </FormField>
              <FormField label="Se não for dia útil" htmlFor="rf-adjust">
                <Select id="rf-adjust" value={r.due.adjust ?? "manter"} onChange={(e) => setDue({ adjust: e.target.value as DueAdjust })} options={optionsOf(ADJUST_LABELS)} />
              </FormField>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <DueFields recurrence={r.recurrence} due={r.due} onChange={setDue} />
              <FormField label="Meta interna" htmlFor="rf-goal" hint="Dias úteis antes do prazo. Zero: sem meta.">
                <Input id="rf-goal" type="number" min={0} max={20} value={Number.isNaN(r.goalDays) ? "" : r.goalDays} onChange={(e) => set({ goalDays: numberOf(e.target.value) ?? NaN })} />
              </FormField>
            </div>
          )}
          {next.length ? (
            <div className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm" aria-live="polite">
              <p className="font-medium text-foreground">Próximos vencimentos</p>
              <ul className="mt-1 text-muted">
                {next.map((o) => (
                  <li key={o.competence}>
                    {competenceLabel(o.competence)}: <span className="text-foreground">{brDate(o.dueDate)}</span>
                    {o.goalDate !== o.dueDate ? ` (meta ${brDate(o.goalDate)})` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {onDemand ? null : (
          <section className="flex flex-col gap-4">
            <h3 className="text-sm font-semibold text-foreground">Quem entra</h3>
            <AudienceFields audience={r.audience} onChange={setAudience} clients={clients} tags={tags} modes={AUDIENCE_MODES} />
            {r.audience.mode !== "escritorio" ? (
              <p className="text-sm text-muted" aria-live="polite">
                {enteringText(entering)}
              </p>
            ) : null}
          </section>
        )}

        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-foreground">Quem faz</h3>
          <FormField label="Responsável" htmlFor="rf-assignee" hint="Vale para o cliente sem responsável definido no departamento.">
            <Select id="rf-assignee" value={r.assigneeId ?? ""} onChange={(e) => set({ assigneeId: e.target.value || undefined })} options={personOptions("Ninguém por enquanto", r.assigneeId)} />
          </FormField>
          <p className="text-sm text-muted">Etapas, na ordem. Cada uma pode ficar com uma pessoa: quando ela termina, a tarefa passa para a seguinte.</p>
          <ol className="flex flex-col gap-2">
            {r.steps.map((s, i) => (
              <li key={s.id} className="flex flex-col gap-2 rounded-lg border border-border p-2 sm:flex-row sm:items-center">
                <Input value={s.label} onChange={(e) => setSteps((steps) => steps.map((x) => (x.id === s.id ? { ...x, label: e.target.value } : x)))} aria-label={`Etapa ${i + 1}`} maxLength={160} placeholder={`Etapa ${i + 1}`} />
                <div className="flex items-center gap-1">
                  <Select className="flex-1 sm:w-44" size="sm" aria-label={`Quem faz a etapa ${i + 1}`} value={s.assigneeId ?? ""} onChange={(e) => setSteps((steps) => steps.map((x) => (x.id === s.id ? { ...x, assigneeId: e.target.value || undefined } : x)))} options={personOptions("Responsável da tarefa", s.assigneeId)} />
                  <Button type="button" size="icon" variant="ghost" className="size-8" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Subir a etapa ${i + 1}`}>
                    <ArrowUp />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" className="size-8" disabled={i === r.steps.length - 1} onClick={() => move(i, 1)} aria-label={`Descer a etapa ${i + 1}`}>
                    <ArrowDown />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" className="size-8" onClick={() => setSteps((steps) => steps.filter((x) => x.id !== s.id))} aria-label={`Tirar a etapa ${i + 1}`}>
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
          {r.steps.length < MAX_STEPS ? (
            <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setSteps((steps) => [...steps, { id: `e${Math.max(0, ...steps.map((s) => Number(s.id.slice(1)) || 0)) + 1}`, label: "" }])}>
              <Plus /> Adicionar etapa
            </Button>
          ) : null}
        </section>

        <details className="text-sm" open={Boolean(routine?.reference || routine?.startCompetence)}>
          <summary className="cursor-pointer font-semibold text-foreground">Mais opções</summary>
          <div className="mt-3 grid gap-4">
            <FormField label="Base legal ou orientação" htmlFor="rf-reference" hint="Aparece em cada tarefa.">
              <Textarea id="rf-reference" value={r.reference ?? ""} onChange={(e) => set({ reference: e.target.value })} rows={3} maxLength={500} />
            </FormField>
            {onDemand ? null : (
              <FormField label="Começar na competência" htmlFor="rf-start" hint="Vazio: do próximo vencimento em diante.">
                <Input id="rf-start" type="month" value={r.startCompetence ?? ""} onChange={(e) => set({ startCompetence: e.target.value || undefined })} className="sm:w-52" />
              </FormField>
            )}
          </div>
        </details>
        <FormError message={error ?? (touched ? problem : null)} />
      </DrawerBody>
      <DrawerFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Salvar rotina
        </Button>
      </DrawerFooter>
    </form>
  );
}
