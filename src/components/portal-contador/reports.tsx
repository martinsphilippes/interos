"use client";

import * as React from "react";
import { Send } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import type { ReportPersonView } from "@/server/accountant-portal/reports";
import { REPORT_INFO, REPORT_KINDS, type ReportKind } from "@/domain/partners/office-reports";
import { formatDateKey } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormError } from "@/components/ui/form-error";
import { Switch, type SwitchProps } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { useRun, type PortalAction } from "./use-run";

/** Muda na hora; se a gravação falhar, volta ao que estava e avisa. */
function ReportSwitch({ checked, save, done, ...props }: Omit<SwitchProps, "checked" | "onCheckedChange"> & { checked: boolean; save: (active: boolean) => Promise<ActionResult<null>>; done: (active: boolean) => string }) {
  const [on, setOn] = React.useOptimistic(checked);
  const [, start] = React.useTransition();
  const change = (active: boolean) =>
    start(async () => {
      setOn(active);
      const result = await save(active);
      if (result.ok) toast.success(done(active), { id: "relatorio" });
      else toast.error(result.error, { id: "relatorio" });
    });
  return <Switch {...props} checked={on} onCheckedChange={change} />;
}

/** Os três relatórios da própria pessoa. */
export function MyReports({ officeId, me, next, save }: { officeId: string; me: ReportPersonView; /** Próximo envio; ausente com o e-mail desligado. */ next?: Record<ReportKind, string>; save: PortalAction }) {
  return (
    <ul className="mb-4 grid gap-3 lg:grid-cols-3">
      {REPORT_KINDS.map((kind) => {
        const { label, when, what } = REPORT_INFO[kind];
        const available = me.available.includes(kind);
        const on = me.on.includes(kind);
        const nextOn = next && formatDateKey(next[kind]);
        return (
          <li key={kind}>
            <Card className="flex h-full flex-col gap-2 p-4">
              <ReportSwitch label={label} description={when} checked={on} disabled={!available && !on} save={(active) => save({ officeId, kind, active })} done={(active) => (!active ? `${label} desligado` : nextOn ? `${label} ligado: o próximo sai em ${nextOn}` : `${label} ligado`)} />
              <p className="text-sm text-muted">{what}</p>
              <p className="mt-auto text-xs text-muted">{!available ? "Precisa do TaskInter, que o escritório não contratou." : !on ? "Desligado." : nextOn ? `Próximo envio: ${nextOn}, de manhã.` : "Ligado."}</p>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

/** Quem mais do escritório recebe cada relatório. */
export function OfficeReports({ officeId, people, save }: { officeId: string; people: ReportPersonView[]; save: PortalAction }) {
  return (
    <table className="w-full text-sm">
      <thead className="border-b border-border text-xs text-muted">
        <tr>
          <th scope="col" className="px-4 py-2.5 text-left font-medium">
            Pessoa
          </th>
          {(["Dia", "Semana", "Mês"] as const).map((h) => (
            <th key={h} scope="col" className="w-18 px-2 py-2.5 text-center font-medium sm:w-28">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {people.map((p) => (
          <tr key={p.id}>
            <th scope="row" className="px-4 py-3 text-left font-medium text-foreground">
              {p.name}
              <span className="block text-xs font-normal text-muted">{p.gets}</span>
            </th>
            {REPORT_KINDS.map((kind) => {
              const { label } = REPORT_INFO[kind];
              const on = p.on.includes(kind);
              return (
                <td key={kind} className="px-2 py-3 text-center align-middle">
                  <ReportSwitch
                    size="sm"
                    aria-label={`${label} para ${p.name}`}
                    title={p.available.includes(kind) ? undefined : "Não há o que enviar com os módulos do escritório"}
                    checked={on}
                    disabled={!p.available.includes(kind) && !on}
                    save={(active) => save({ officeId, kind, active, personId: p.id })}
                    done={(active) => `${label} ${active ? "ligado" : "desligado"} para ${p.name}`}
                  />
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Pede agora, para o próprio e-mail, o relatório que está na prévia. */
export function SendReportNow({ officeId, kind, send }: { officeId: string; kind: ReportKind; send: PortalAction<{ email: string }> }) {
  const { error, pending, run } = useRun(send, () => undefined);
  return (
    <div className="flex flex-col gap-2">
      <Button variant="outline" size="sm" className="self-start" loading={pending} onClick={() => run({ officeId, kind }, (r) => `Enviado para ${r.email}`)}>
        <Send /> Enviar para mim agora
      </Button>
      <FormError message={error} />
    </div>
  );
}

/** O próprio e-mail, isolado da página: sem scripts, com os links abrindo em outra aba. */
export function ReportPreview({ html, title }: { html: string; title: string }) {
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = React.useState(640);
  React.useEffect(() => {
    const fit = () => {
      const body = frame.current?.contentDocument?.body;
      if (body?.offsetHeight) setHeight(body.offsetHeight);
    };
    const el = frame.current;
    fit();
    el?.addEventListener("load", fit);
    window.addEventListener("resize", fit);
    return () => {
      el?.removeEventListener("load", fit);
      window.removeEventListener("resize", fit);
    };
  }, [html]);
  return <iframe ref={frame} srcDoc={html} title={title} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" style={{ height }} className="block w-full border-0 bg-[#eef2f8]" />;
}
