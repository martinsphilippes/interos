"use client";

/** O texto de um envio em lote: o modelo, o que falta escrever e como a primeira mensagem chega. */
import Link from "next/link";
import { FileText } from "lucide-react";
import { FIELD_MAX, type TemplateField } from "@/domain/partners/office-chat-templates";
import type { ChannelOption, TemplateOption } from "@/server/accountant-portal/chat";
import { formatNumber } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CHAT_TEMPLATES_PATH } from "./chat-path";

export interface AskedField extends TemplateField {
  /** Posição no modelo. */
  at: number;
  /** Quantas mensagens usam o que for escrito; as outras já têm o seu. Ausente: todas. */
  only?: number;
}

export interface BatchMessageProps {
  /** Números ligados; com um só, não há o que escolher. */
  channels: readonly ChannelOption[];
  channelId: string;
  onChannel: (id: string) => void;
  sending: boolean;
  /** Os que o número escolhido tem. */
  templates: readonly TemplateOption[];
  templateId?: string;
  onTemplate: (id: string) => void;
  /** Por que o modelo de sempre ainda não serve. */
  problem?: string;
  fields: readonly AskedField[];
  typed: readonly (string | undefined)[];
  onType: (at: number, value: string) => void;
  /** Tentou mandar com campo vazio. */
  asked: boolean;
  preview: { text: string; to?: string; file?: string };
}

export const batchFieldId = (at: number): string => `campo-${at}`;

export function BatchMessage({ channels, channelId, onChannel, sending, templates, templateId, onTemplate, problem, fields, typed, onType, asked, preview }: BatchMessageProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Mensagem</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 pt-0">
        {channels.length > 1 ? (
          <FormField label="Número que manda" htmlFor="numero">
            <Select id="numero" value={channelId} disabled={sending} onChange={(e) => onChannel(e.target.value)} options={channels.map((c) => ({ value: c.id, label: [...new Set([c.label, c.phone])].join(" · ") }))} />
          </FormField>
        ) : null}
        {templateId ? null : (
          <div role="status" className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
            {problem} Sem modelo aprovado, só recebe quem escreveu nas últimas 24 horas.{" "}
            <Link href={CHAT_TEMPLATES_PATH} className="font-medium underline underline-offset-2">
              Ver os modelos
            </Link>
          </div>
        )}
        {templates.length > 1 || (templates.length && !templateId) ? (
          <FormField label="Modelo" htmlFor="modelo">
            <Select id="modelo" value={templateId ?? ""} onChange={(e) => onTemplate(e.target.value)} options={[...(templateId ? [] : [{ value: "", label: "Escolha um modelo aprovado", disabled: true }]), ...templates.map((t) => ({ value: t.id, label: t.title }))]} />
          </FormField>
        ) : null}
        {fields.map((f) => {
          const value = typed[f.at] ?? "";
          const field = {
            id: batchFieldId(f.at),
            value,
            maxLength: FIELD_MAX,
            invalid: asked && !value.trim(),
            onChange: (e: { target: { value: string } }) => onType(f.at, e.target.value),
          };
          return (
            <FormField
              key={`${templateId}-${f.at}`}
              label={f.label}
              htmlFor={field.id}
              required
              error={field.invalid ? `Preencha: ${f.label}.` : undefined}
              hint={f.only ? `Só para ${f.only === 1 ? "a mensagem que não tem" : `as ${formatNumber(f.only)} mensagens que não têm`} esta informação.` : undefined}
            >
              {f.key === "livre" ? <Textarea {...field} rows={4} /> : <Input {...field} />}
            </FormField>
          );
        })}
        <div>
          <p className="mb-1.5 text-sm font-medium text-foreground">Como chega{preview.to ? ` para ${preview.to}` : ""}</p>
          <div className="rounded-2xl rounded-br-md border border-brand/25 bg-brand-soft px-3 py-2 text-sm">
            {preview.file ? (
              <p className="mb-2 flex items-center gap-2 rounded-lg bg-surface/70 px-2.5 py-2">
                <FileText className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 truncate">{preview.file}</span>
              </p>
            ) : null}
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{preview.text}</p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
