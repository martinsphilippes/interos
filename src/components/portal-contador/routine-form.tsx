"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS, SUGGESTED_TAGS, TAX_REGIMES, TAX_REGIME_LABELS, parseTags, type OfficeDepartment } from "@/domain/partners/office-clients";
import {
  MAX_STEPS,
  MONTH_NAMES,
  ROUTINE_RECURRENCES,
  ROUTINE_RECURRENCE_LABELS,
  audienceOf,
  brDate,
  competenceLabel,
  nextOccurrences,
  routineProblem,
  type AudienceMode,
  type DueAdjust,
  type DueKind,
  type OfficeRoutine,
  type RoutineDue,
  type RoutineInput,
  type RoutineRecurrence,
  type RoutineStep,
} from "@/domain/partners/office-tasks";
import type { RoutineClient, TaskPerson, TaskSync } from "@/server/accountant-portal/tasks";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DrawerBody, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ClientPicker } from "./client-picker";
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

const DUE_KIND_LABELS: Record<DueKind, string> = { dia: "Dia do mês", dia_util: "Dia útil", ultimo_dia_util: "Último dia útil" };
const ADJUST_LABELS: Record<DueAdjust, string> = { postergar: "Passa para o próximo dia útil", antecipar: "Antecipa para o dia útil anterior", manter: "Fica no mesmo dia" };
const MONTHS_AFTER = ["No próprio mês", "No mês seguinte", "No 2º mês seguinte", "No 3º mês seguinte"];
const AUDIENCE_LABELS: Record<AudienceMode, string> = { filtro: "Clientes por regime e etiqueta", clientes: "Clientes que eu escolher", escritorio: "O próprio escritório (uma tarefa só)" };
const options = <T extends string>(labels: Record<T, string>, keys: readonly T[] = Object.keys(labels) as T[]) => keys.map((value) => ({ value, label: labels[value] }));

/** O prazo começa coerente quando a frequência muda. */
function dueFor(recurrence: RoutineRecurrence, due: RoutineDue): RoutineDue {
  if (recurrence === "sob_demanda") return { kind: "dia", day: 10, adjust: "postergar" };
  if (recurrence === "anual") return { ...due, month: due.month ?? 3, yearsAfter: due.yearsAfter ?? 1, monthsAfter: undefined, day: due.day ?? 20 };
  return { ...due, month: undefined, yearsAfter: undefined, monthsAfter: due.monthsAfter ?? 1, day: due.day ?? 20 };
}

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
  const number = (v: string) => (v === "" ? undefined : Number(v));
  const personOptions = (empty: string, current?: string) => [{ value: "", label: empty }, ...(current && !people.some((p) => p.id === current) ? [{ value: current, label: "Quem saiu do escritório" }] : []), ...people.map((p) => ({ value: p.id, label: p.name }))];
  const move = (i: number, by: -1 | 1) =>
    setSteps((steps) => {
      const copy = [...steps];
      [copy[i], copy[i + by]] = [copy[i + by], copy[i]];
      return copy;
    });
  const toggle = <T extends string>(list: readonly T[], value: T, on: boolean) => (on ? [...list, value] : list.filter((v) => v !== value));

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
            <Select id="rf-department" value={r.department} onChange={(e) => set({ department: e.target.value as OfficeDepartment })} options={options(OFFICE_DEPARTMENT_LABELS, OFFICE_DEPARTMENTS)} />
          </FormField>
          <FormField label="Quando acontece" htmlFor="rf-recurrence" hint={routine ? "Não muda depois de criada." : undefined}>
            <Select id="rf-recurrence" value={r.recurrence} disabled={Boolean(routine)} onChange={(e) => set({ recurrence: e.target.value as RoutineRecurrence, due: dueFor(e.target.value as RoutineRecurrence, r.due) })} options={options(ROUTINE_RECURRENCE_LABELS, ROUTINE_RECURRENCES)} />
          </FormField>
        </section>

        <section className="flex flex-col gap-4">
          <h3 className="text-sm font-semibold text-foreground">Prazo</h3>
          {onDemand ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Terminar em quantos dias" htmlFor="rf-day" required>
                <Input id="rf-day" type="number" min={0} max={365} value={r.due.day ?? ""} onChange={(e) => setDue({ day: number(e.target.value) })} required />
              </FormField>
              <FormField label="Se não for dia útil" htmlFor="rf-adjust">
                <Select id="rf-adjust" value={r.due.adjust ?? "manter"} onChange={(e) => setDue({ adjust: e.target.value as DueAdjust })} options={options(ADJUST_LABELS)} />
              </FormField>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Vence no" htmlFor="rf-kind">
                <Select id="rf-kind" value={r.due.kind} onChange={(e) => setDue({ kind: e.target.value as DueKind, day: e.target.value === "dia_util" ? 5 : e.target.value === "dia" ? 20 : undefined })} options={options(DUE_KIND_LABELS)} />
              </FormField>
              {r.due.kind !== "ultimo_dia_util" ? (
                <FormField label={r.due.kind === "dia" ? "Dia" : "Qual dia útil"} htmlFor="rf-day" required>
                  <Input id="rf-day" type="number" min={1} max={r.due.kind === "dia" ? 31 : 22} value={r.due.day ?? ""} onChange={(e) => setDue({ day: number(e.target.value) })} required />
                </FormField>
              ) : null}
              {r.recurrence === "anual" ? (
                <>
                  <FormField label="Mês" htmlFor="rf-month">
                    <Select id="rf-month" value={String(r.due.month ?? 3)} onChange={(e) => setDue({ month: Number(e.target.value) })} options={MONTH_NAMES.map((m, i) => ({ value: String(i + 1), label: m }))} />
                  </FormField>
                  <FormField label="Refere-se" htmlFor="rf-years">
                    <Select id="rf-years" value={String(r.due.yearsAfter ?? 0)} onChange={(e) => setDue({ yearsAfter: Number(e.target.value) })} options={[{ value: "1", label: "ao ano anterior" }, { value: "0", label: "ao próprio ano" }]} />
                  </FormField>
                </>
              ) : (
                <FormField label={r.recurrence === "trimestral" ? "Depois do fim do trimestre" : "Em relação ao mês de referência"} htmlFor="rf-after">
                  <Select id="rf-after" value={String(r.due.monthsAfter ?? 0)} onChange={(e) => setDue({ monthsAfter: Number(e.target.value) })} options={MONTHS_AFTER.map((label, i) => ({ value: String(i), label }))} />
                </FormField>
              )}
              {r.due.kind === "dia" ? (
                <FormField label="Se não for dia útil" htmlFor="rf-adjust">
                  <Select id="rf-adjust" value={r.due.adjust ?? "manter"} onChange={(e) => setDue({ adjust: e.target.value as DueAdjust })} options={options(ADJUST_LABELS)} />
                </FormField>
              ) : null}
              {r.due.kind === "dia_util" ? <Checkbox className="sm:col-span-2" checked={Boolean(r.due.saturday)} onCheckedChange={(on) => setDue({ saturday: on === true })} label="Contar o sábado como dia útil" description="É a regra do 5º dia útil do salário." /> : null}
              <FormField label="Meta interna" htmlFor="rf-goal" hint="Dias úteis antes do prazo. Zero: sem meta.">
                <Input id="rf-goal" type="number" min={0} max={20} value={Number.isNaN(r.goalDays) ? "" : r.goalDays} onChange={(e) => set({ goalDays: number(e.target.value) ?? NaN })} />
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
            <Select aria-label="Quem entra" value={r.audience.mode} onChange={(e) => setAudience({ mode: e.target.value as AudienceMode })} options={options(AUDIENCE_LABELS)} />
            {r.audience.mode === "filtro" ? (
              <>
                <fieldset>
                  <legend className="mb-2 text-sm text-muted">Regimes</legend>
                  <div className="grid gap-x-4 sm:grid-cols-2 md:gap-y-2">
                    {TAX_REGIMES.map((x) => (
                      <Checkbox key={x} checked={r.audience.regimes.includes(x)} onCheckedChange={(on) => setAudience({ regimes: toggle(r.audience.regimes, x, on === true) })} label={TAX_REGIME_LABELS[x]} />
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="mb-2 text-sm text-muted">Com uma destas etiquetas</legend>
                  <div className="grid gap-x-4 sm:grid-cols-2 md:gap-y-2">
                    {parseTags([...r.audience.tags, ...tags, ...SUGGESTED_TAGS].join(",")).map((t) => (
                      <Checkbox key={t} checked={r.audience.tags.includes(t)} onCheckedChange={(on) => setAudience({ tags: toggle(r.audience.tags, t, on === true) })} label={t} />
                    ))}
                  </div>
                </fieldset>
                <p className="text-xs text-muted">Sem marcar nada, entram todos os clientes ativos.</p>
              </>
            ) : null}
            {r.audience.mode === "clientes" ? <ClientPicker clients={clients} selected={new Set(r.audience.clientIds)} onChange={(ids) => setAudience({ clientIds: [...ids] })} /> : null}
            {r.audience.mode !== "escritorio" ? (
              <p className="text-sm text-muted" aria-live="polite">
                {entering.length === 0 ? "Nenhum cliente entra hoje." : `${entering.length === 1 ? "Entra 1 cliente" : `Entram ${entering.length} clientes`}: ${entering.slice(0, 5).map((c) => c.name).join(", ")}${entering.length > 5 ? "…" : "."}`}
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
