import { officialUrl } from "@/domain/partners/office-assistant";
import type { AssistantComment } from "@/server/partners/assistant";
import { formatDate } from "@/lib/format";
import { Markdown } from "@/components/ui/markdown";

/** O que as pessoas do escritório disseram que faltou nas respostas do Assistente de IA, com a pergunta e a resposta. */
export function AssistantComments({ comments }: { comments: readonly AssistantComment[] }) {
  return (
    <ul className="flex flex-col divide-y divide-border">
      {comments.map((c) => (
        <li key={c.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
          <p className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{c.feedback}</p>
          <p className="text-sm text-muted [overflow-wrap:anywhere]">Pergunta: {c.question}</p>
          <details className="text-sm">
            <summary className="w-fit cursor-pointer py-1 text-brand-fg hover:underline">Ver a resposta</summary>
            <Markdown source={c.answer} escapes linkOf={officialUrl} noteOf={(n) => (c.sources[n - 1] ? { href: c.sources[n - 1].url, title: c.sources[n - 1].title } : null)} className="mt-1 rounded-lg bg-surface-muted p-3 text-sm" />
          </details>
          <p className="text-xs text-muted">{formatDate(c.at)}</p>
        </li>
      ))}
    </ul>
  );
}
