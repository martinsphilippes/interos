"use client";

/** Onde um envio em lote começa: as guias que esperam no DriveInter, as que acabaram de sair do sistema, ou um aviso. */
import * as React from "react";
import Link from "next/link";
import { ChevronRight, FolderOpen, Megaphone } from "lucide-react";
import { addMonths, monthOf } from "@/domain/partners/bank-calendar";
import { periodText } from "@/domain/partners/office-chat-batch";
import { DRIVE_MAX_BATCH, competenceOptions } from "@/domain/partners/office-drive";
import type { BatchStart } from "@/server/accountant-portal/chat-batches";
import { formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { NOTICE_HREF, folderBatchHref } from "./chat-path";
import { DriveUploadButton } from "./drive-upload";

/** Sugestões à vista antes de "Mostrar todas". */
const SHOWN = 6;

const counted = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;

export function BatchStarter({ officeId, home, upload }: { officeId: string; home: BatchStart; /** Guardar arquivos no DriveInter. */ upload: boolean }) {
  const [all, setAll] = React.useState(false);
  const [folder, setFolder] = React.useState(home.folders[0]?.key ?? "");
  const [month, setMonth] = React.useState(addMonths(monthOf(home.today), -1));
  const nameOf = (key: string) => home.folders.find((f) => f.key === key)?.label ?? "Pasta";
  const shown = all ? home.suggestions : home.suggestions.slice(0, SHOWN);
  return (
    <div className="@container">
      <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Guardado no DriveInter e ainda não mandado</CardTitle>
            <CardDescription>{home.suggestions.length ? "Escolha uma pasta. Você confere quem recebe antes de sair." : "Nada esperando neste mês nem nos dois anteriores."}</CardDescription>
          </CardHeader>
          {shown.length ? (
            <ul className="border-t border-border">
              {shown.map((s) => (
                <li key={`${s.folder}|${s.competence}`} className="border-b border-border last:border-b-0">
                  <Link href={folderBatchHref(s.folder, s.competence)} className="flex min-h-14 items-center gap-3 px-5 py-2.5 transition-colors hover:bg-surface-hover">
                    <FolderOpen className="size-5 shrink-0 text-brand-fg" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">
                        {nameOf(s.folder)} · {periodText(s.competence)}
                      </span>
                      <span className="block text-sm text-muted">
                        {counted(s.files, "arquivo", "arquivos")} de {counted(s.clients, "cliente", "clientes")}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          {home.suggestions.length > shown.length ? (
            <div className="border-t border-border px-3 py-2">
              <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => setAll(true)}>
                Mostrar todas ({home.suggestions.length})
              </Button>
            </div>
          ) : null}
          <CardContent className="border-t border-border">
            <p className="mb-2 text-sm font-medium text-foreground">Outra pasta ou mês</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Select aria-label="Pasta" value={folder} onChange={(e) => setFolder(e.target.value)} options={home.folders.map((f) => ({ value: f.key, label: f.label }))} />
              <Select aria-label="Mês" value={month} onChange={(e) => setMonth(e.target.value)} options={competenceOptions(home.today)} />
              <Button asChild variant="outline" className="max-md:h-11">
                <Link href={folderBatchHref(folder, month)}>Conferir</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
        <div className="flex flex-col gap-4">
          {upload ? (
            <Card>
              <CardHeader>
                <CardTitle>Guias que estão no computador</CardTitle>
                <CardDescription>
                  O cliente, a pasta e o mês são reconhecidos pelo nome do arquivo. Tudo fica guardado no DriveInter. Até {DRIVE_MAX_BATCH} por vez.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <DriveUploadButton officeId={officeId} today={home.today} clients={home.clients} folders={home.folders} own={home.own} preset={{}} whatsapp="seguir" />
                <span className="text-sm text-muted pointer-coarse:hidden">ou solte em qualquer ponto da tela</span>
              </CardContent>
            </Card>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>Um aviso para vários clientes</CardTitle>
              <CardDescription>O mesmo texto para todos, para um regime, para uma etiqueta ou para quem você escolher: recesso, prazo que mudou, documento que falta.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild variant="outline" className="max-md:h-11">
                <Link href={NOTICE_HREF}>
                  <Megaphone /> Escrever um aviso
                </Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
