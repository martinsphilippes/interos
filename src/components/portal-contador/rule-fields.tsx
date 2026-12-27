"use client";

/** Prazo e público do que se repete: as rotinas do TaskInter e os pedidos do AppInter usam a mesma regra e os mesmos campos. */
import { SUGGESTED_TAGS, TAX_REGIMES, TAX_REGIME_LABELS, parseTags } from "@/domain/partners/office-clients";
import { MONTH_NAMES, type AudienceMode, type DueAdjust, type DueKind, type RoutineAudience, type RoutineDue, type RoutineRecurrence } from "@/domain/partners/office-tasks";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ClientPicker, type PickerClient } from "./client-picker";

const DUE_KIND_LABELS: Record<DueKind, string> = { dia: "Dia do mês", dia_util: "Dia útil", ultimo_dia_util: "Último dia útil" };
export const ADJUST_LABELS: Record<DueAdjust, string> = { postergar: "Passa para o próximo dia útil", antecipar: "Antecipa para o dia útil anterior", manter: "Fica no mesmo dia" };
const MONTHS_AFTER = ["No próprio mês", "No mês seguinte", "No 2º mês seguinte", "No 3º mês seguinte"];
const AUDIENCE_LABELS: Record<AudienceMode, string> = { filtro: "Clientes por regime e etiqueta", clientes: "Clientes que eu escolher", escritorio: "O próprio escritório (uma tarefa só)" };

export const optionsOf = <T extends string>(labels: Record<T, string>, keys: readonly T[] = Object.keys(labels) as T[]) => keys.map((value) => ({ value, label: labels[value] }));
export const numberOf = (typed: string): number | undefined => (typed === "" ? undefined : Number(typed));

/** O prazo começa coerente quando a frequência muda. */
export function dueFor(recurrence: RoutineRecurrence, due: RoutineDue): RoutineDue {
  if (recurrence === "sob_demanda") return { kind: "dia", day: 10, adjust: "postergar" };
  if (recurrence === "anual") return { ...due, month: due.month ?? 3, yearsAfter: due.yearsAfter ?? 1, monthsAfter: undefined, day: due.day ?? 20 };
  return { ...due, month: undefined, yearsAfter: undefined, monthsAfter: due.monthsAfter ?? 1, day: due.day ?? 20 };
}

/** Quando vence, para o que se repete. Vai dentro de uma grade de duas colunas. */
export function DueFields({ recurrence, due, onChange }: { recurrence: RoutineRecurrence; due: RoutineDue; onChange: (patch: Partial<RoutineDue>) => void }) {
  return (
    <>
      <FormField label="Vence no" htmlFor="rf-kind">
        <Select id="rf-kind" value={due.kind} onChange={(e) => onChange({ kind: e.target.value as DueKind, day: e.target.value === "dia_util" ? 5 : e.target.value === "dia" ? 20 : undefined })} options={optionsOf(DUE_KIND_LABELS)} />
      </FormField>
      {due.kind !== "ultimo_dia_util" ? (
        <FormField label={due.kind === "dia" ? "Dia" : "Qual dia útil"} htmlFor="rf-day" required>
          <Input id="rf-day" type="number" min={1} max={due.kind === "dia" ? 31 : 22} value={due.day ?? ""} onChange={(e) => onChange({ day: numberOf(e.target.value) })} required />
        </FormField>
      ) : null}
      {recurrence === "anual" ? (
        <>
          <FormField label="Mês" htmlFor="rf-month">
            <Select id="rf-month" value={String(due.month ?? 3)} onChange={(e) => onChange({ month: Number(e.target.value) })} options={MONTH_NAMES.map((m, i) => ({ value: String(i + 1), label: m }))} />
          </FormField>
          <FormField label="Refere-se" htmlFor="rf-years">
            <Select id="rf-years" value={String(due.yearsAfter ?? 0)} onChange={(e) => onChange({ yearsAfter: Number(e.target.value) })} options={[{ value: "1", label: "ao ano anterior" }, { value: "0", label: "ao próprio ano" }]} />
          </FormField>
        </>
      ) : (
        <FormField label={recurrence === "trimestral" ? "Depois do fim do trimestre" : "Em relação ao mês de referência"} htmlFor="rf-after">
          <Select id="rf-after" value={String(due.monthsAfter ?? 0)} onChange={(e) => onChange({ monthsAfter: Number(e.target.value) })} options={MONTHS_AFTER.map((label, i) => ({ value: String(i), label }))} />
        </FormField>
      )}
      {due.kind === "dia" ? (
        <FormField label="Se não for dia útil" htmlFor="rf-adjust">
          <Select id="rf-adjust" value={due.adjust ?? "manter"} onChange={(e) => onChange({ adjust: e.target.value as DueAdjust })} options={optionsOf(ADJUST_LABELS)} />
        </FormField>
      ) : null}
      {due.kind === "dia_util" ? <Checkbox className="sm:col-span-2" checked={Boolean(due.saturday)} onCheckedChange={(on) => onChange({ saturday: on === true })} label="Contar o sábado como dia útil" description="É a regra do 5º dia útil do salário." /> : null}
    </>
  );
}

const toggle = <T extends string>(list: readonly T[], value: T, on: boolean) => (on ? [...list, value] : list.filter((v) => v !== value));

export interface AudienceFieldsProps {
  audience: RoutineAudience;
  onChange: (patch: Partial<RoutineAudience>) => void;
  clients: readonly PickerClient[];
  /** Etiquetas que os clientes do escritório já têm. */
  tags: readonly string[];
  modes: readonly AudienceMode[];
  hintOf?: (client: PickerClient) => string | undefined;
}

/** Para quem vale: por regime e etiqueta (o cliente novo entra sozinho) ou escolhendo um a um. */
export function AudienceFields({ audience, onChange, clients, tags, modes, hintOf }: AudienceFieldsProps) {
  return (
    <>
      <Select aria-label="Quem entra" value={audience.mode} onChange={(e) => onChange({ mode: e.target.value as AudienceMode })} options={optionsOf(AUDIENCE_LABELS, modes)} />
      {audience.mode === "filtro" ? (
        <>
          <fieldset>
            <legend className="mb-2 text-sm text-muted">Regimes</legend>
            <div className="grid gap-x-4 sm:grid-cols-2 md:gap-y-2">
              {TAX_REGIMES.map((x) => (
                <Checkbox key={x} checked={audience.regimes.includes(x)} onCheckedChange={(on) => onChange({ regimes: toggle(audience.regimes, x, on === true) })} label={TAX_REGIME_LABELS[x]} />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm text-muted">Com uma destas etiquetas</legend>
            <div className="grid gap-x-4 sm:grid-cols-2 md:gap-y-2">
              {parseTags([...audience.tags, ...tags, ...SUGGESTED_TAGS].join(",")).map((t) => (
                <Checkbox key={t} checked={audience.tags.includes(t)} onCheckedChange={(on) => onChange({ tags: toggle(audience.tags, t, on === true) })} label={t} />
              ))}
            </div>
          </fieldset>
          <p className="text-xs text-muted">Sem marcar nada, entram todos os clientes ativos.</p>
        </>
      ) : null}
      {audience.mode === "clientes" ? <ClientPicker clients={clients} selected={new Set(audience.clientIds)} onChange={(ids) => onChange({ clientIds: [...ids] })} hintOf={hintOf} /> : null}
    </>
  );
}

/** "Entram 12 clientes: A, B, C…" */
export function enteringText(entering: readonly { name: string }[]): string {
  if (!entering.length) return "Nenhum cliente entra hoje.";
  const names = entering.slice(0, 5).map((c) => c.name);
  return `${entering.length === 1 ? "Entra 1 cliente" : `Entram ${entering.length} clientes`}: ${names.join(", ")}${entering.length > names.length ? "…" : "."}`;
}
