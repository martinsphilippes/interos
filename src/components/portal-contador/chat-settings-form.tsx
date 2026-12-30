"use client";

/** Como o escritório atende pelo WhatsApp: assinatura, horário, aviso de espera e as mensagens automáticas. */
import * as React from "react";
import {
  AUTO_TEXT_MAX,
  DEFAULT_MENU_TEXT,
  MENU_BUTTON,
  WARN_MINUTES,
  WEEK_DAYS,
  checkHours,
  closedTextOf,
  menuOptions,
  type DayHours,
} from "@/domain/partners/office-chat";
import { OFFICE_DEPARTMENTS, OFFICE_DEPARTMENT_LABELS, type OfficeDepartment } from "@/domain/partners/office-clients";
import type { ChatSettingsView } from "@/server/accountant-portal/chat-settings";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useRun, type PortalAction } from "./use-run";

/** A semana de trabalho começa na segunda. */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
const WORK_DAY = { from: "08:00", to: "18:00" };
const WARN_LABELS: Record<(typeof WARN_MINUTES)[number], string> = { 0: "Não avisar", 15: "15 minutos", 30: "30 minutos", 60: "1 hora", 120: "2 horas", 240: "4 horas" };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** O texto que o escritório escreveu. Em branco, ou igual ao automático, não há o que guardar. */
const ownText = (text: string | undefined, automatic: string) => (text?.trim() && text.trim() !== automatic ? text.trim() : undefined);

/** Só o que mudou. Texto automático vai em branco: é assim que o servidor volta a escrevê-lo. */
function changesOf(f: ChatSettingsView, was: ChatSettingsView): Partial<ChatSettingsView> {
  const now = { ...f, closedText: ownText(f.closedText, closedTextOf(f.hours)), menuText: ownText(f.menuText, DEFAULT_MENU_TEXT) };
  const keys = (Object.keys(now) as (keyof ChatSettingsView)[]).filter((k) => !same(now[k], was[k]));
  return Object.fromEntries(keys.map((k) => [k, now[k] ?? ""]));
}

export function SettingsForm({ officeId, settings, save }: { officeId: string; settings: ChatSettingsView; save: PortalAction }) {
  const [f, setF] = React.useState(settings);
  const { error, setError, pending, run } = useRun(save, () => undefined);
  const set = (patch: Partial<ChatSettingsView>) => {
    setError(null);
    setF((x) => ({ ...x, ...patch }));
  };
  const changes = changesOf(f, settings);
  const changed = Object.keys(changes).length > 0;
  const setDay = (i: number, day: DayHours) => set({ hours: f.hours.map((d, at) => (at === i ? day : d)) });
  const wrong = (day: DayHours) => day !== null && !checkHours([day, null, null, null, null, null, null]);
  const monday = f.hours[1];
  const uneven = monday && !wrong(monday) && [2, 3, 4, 5].some((i) => f.hours[i] && !same(f.hours[i], monday));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Atendimento</CardTitle>
        <CardDescription>Vale para todos os números do escritório.</CardDescription>
      </CardHeader>
      <CardContent className="pt-1">
        <form
          noValidate
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (!checkHours(f.hours)) return setError("Confira os horários: o fim precisa ser depois do começo.");
            run({ officeId, settings: changes }, "Ajustes salvos");
          }}
        >
          <div className="flex flex-col gap-4">
            <Switch checked={f.sign} onCheckedChange={(sign) => set({ sign })} label="Pôr o nome de quem responde" description="A mensagem começa com o primeiro nome da pessoa: o cliente sabe com quem está falando." />
            <Switch checked={f.showRead} onCheckedChange={(showRead) => set({ showRead })} label="Mostrar ao cliente que a mensagem foi lida" description="Os dois tracinhos azuis aparecem para ele quando alguém da equipe abre a conversa." />
          </div>

          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium text-foreground">Horário de atendimento</legend>
            {WEEK.map((i) => (
              <DayRow key={i} index={i} day={f.hours[i]} wrong={wrong(f.hours[i])} onChange={(day) => setDay(i, day)} suggested={f.hours.slice(0, i).findLast((d) => d && !wrong(d)) ?? WORK_DAY} />
            ))}
            {uneven ? (
              <Button variant="link" size="sm" className="self-start px-0 max-md:h-11" onClick={() => set({ hours: f.hours.map((d, i) => (d && i > 1 && i < 6 ? monday : d)) })}>
                Repetir o horário de segunda até sexta
              </Button>
            ) : null}
          </fieldset>

          <FormField label="Avisar quando um cliente esperar mais de" htmlFor="cs-warn" hint="O aviso vai para quem cuida da conversa ou, se ninguém cuida, para o responsável. Só conta o horário de atendimento.">
            <Select id="cs-warn" className="sm:max-w-56" value={String(f.warnMinutes)} onChange={(e) => set({ warnMinutes: Number(e.target.value) })} options={WARN_MINUTES.map((m) => ({ value: String(m), label: WARN_LABELS[m] }))} />
          </FormField>

          <section aria-labelledby="cs-auto" className="flex flex-col gap-4 border-t border-border pt-5">
            <div>
              <h4 id="cs-auto" className="text-sm font-medium text-foreground">
                Mensagens automáticas
              </h4>
              <p className="text-xs text-muted">Saem sozinhas e contam nas respostas do mês. Quem já está falando com alguém da equipe não recebe.</p>
            </div>
            <Switch checked={f.closedOn} onCheckedChange={(closedOn) => set({ closedOn })} label="Responder quem escreve fora do horário" description="Uma vez só em cada noite ou fim de semana." />
            {f.closedOn ? <AutoText id="cs-closed" value={f.closedText} automatic={closedTextOf(f.hours)} note="O texto acompanha o horário acima." onChange={(closedText) => set({ closedText })} /> : null}
            <Switch checked={f.menuOn} onCheckedChange={(menuOn) => set({ menuOn })} label="Perguntar o setor a quem começa uma conversa" description="A conversa já chega para quem cuida daquele setor no cliente." />
            {f.menuOn ? (
              <>
                <AutoText id="cs-menu" value={f.menuText} automatic={DEFAULT_MENU_TEXT} onChange={(menuText) => set({ menuText })} />
                <Departments chosen={f.menuDepartments} onChange={(menuDepartments) => set({ menuDepartments })} />
                <MenuPreview text={f.menuText?.trim() || DEFAULT_MENU_TEXT} departments={f.menuDepartments} />
              </>
            ) : null}
          </section>

          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={pending} disabled={!changed} className="max-md:h-11">
              Salvar
            </Button>
            {changed ? <span className="text-sm text-muted">Há mudanças que ainda não foram salvas.</span> : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function DayRow({ index, day, wrong, suggested, onChange }: { index: number; day: DayHours; wrong: boolean; suggested: DayHours; onChange: (day: DayHours) => void }) {
  const name = WEEK_DAYS[index];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
        <Checkbox className="w-24 items-center md:py-2" checked={day !== null} onCheckedChange={(on) => onChange(on === true ? suggested : null)} label={name} />
        {day ? (
          <span className="flex items-center gap-2 text-sm text-muted">
            <Input type="time" className="w-[6.5rem] md:w-32" value={day.from} invalid={wrong} onChange={(e) => onChange({ ...day, from: e.target.value })} aria-label={`${name}: começa às`} />
            às
            <Input type="time" className="w-[6.5rem] md:w-32" value={day.to} invalid={wrong} onChange={(e) => onChange({ ...day, to: e.target.value })} aria-label={`${name}: termina às`} />
          </span>
        ) : (
          <span className="text-sm text-muted">Não atende</span>
        )}
      </div>
      {wrong ? (
        <p role="alert" className="text-xs text-danger-fg">
          O fim precisa ser depois do começo.
        </p>
      ) : null}
    </div>
  );
}

/** Enquanto o escritório não escreve o dele, mostra o automático, que é o que sai. */
function AutoText({ id, value, automatic, note, onChange }: { id: string; value: string | undefined; automatic: string; note?: string; onChange: (text: string | undefined) => void }) {
  const own = value !== undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Textarea id={id} className="field-sizing-content" aria-label="Mensagem" value={value ?? automatic} placeholder={automatic} onChange={(e) => onChange(e.target.value)} onBlur={() => own && !ownText(value, automatic) && onChange(undefined)} rows={3} maxLength={AUTO_TEXT_MAX} />
      {own ? (
        <Button variant="link" size="sm" className="self-start px-0 max-md:h-11" onClick={() => onChange(undefined)}>
          Voltar ao texto automático
        </Button>
      ) : note ? (
        <p className="text-xs text-muted">{note}</p>
      ) : null}
    </div>
  );
}

function Departments({ chosen, onChange }: { chosen: readonly OfficeDepartment[]; onChange: (next: OfficeDepartment[]) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm text-foreground">Setores do menu</legend>
      <div className="grid grid-cols-2 gap-x-4 md:gap-y-2 @lg:grid-cols-3">
        {OFFICE_DEPARTMENTS.map((d) => (
          <Checkbox key={d} checked={chosen.includes(d)} onCheckedChange={(on) => onChange(OFFICE_DEPARTMENTS.filter((x) => (x === d ? on === true : chosen.includes(x))))} label={d === "outro" ? "Outro assunto" : OFFICE_DEPARTMENT_LABELS[d]} />
        ))}
      </div>
      {chosen.length < 2 ? (
        <p role="alert" className="mt-1.5 text-xs text-danger-fg">
          Marque pelo menos dois.
        </p>
      ) : null}
    </fieldset>
  );
}

function MenuPreview({ text, departments }: { text: string; departments: readonly OfficeDepartment[] }) {
  return (
    <div>
      <p className="mb-1.5 text-sm text-foreground">Como chega</p>
      <div className="max-w-sm rounded-2xl rounded-br-md border border-brand/25 bg-brand-soft text-sm">
        <p className="whitespace-pre-wrap px-3 py-2 [overflow-wrap:anywhere]">{text}</p>
        <p className="border-t border-brand/25 px-3 py-2 text-center font-medium text-brand-fg">{MENU_BUTTON}</p>
      </div>
      <p className="mt-1.5 text-xs text-muted">Ao tocar, o cliente escolhe entre {new Intl.ListFormat("pt-BR", { type: "disjunction" }).format(menuOptions(departments).map((o) => o.title))}.</p>
    </div>
  );
}
