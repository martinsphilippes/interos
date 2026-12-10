"use client";

import { AlertTriangle, CalendarDays, CheckCircle2, Kanban, ListChecks, Users } from "lucide-react";
import { ScrollRow } from "@/components/ui/scroll-row";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TASK_VIEWS, TASK_VIEW_LABELS, type TaskView } from "./task-model";
import { useTaskUrl } from "./use-task-url";

const ICONS: Record<TaskView, React.ReactNode> = {
  minha: <ListChecks />,
  equipe: <Users />,
  kanban: <Kanban />,
  calendario: <CalendarDays />,
  atrasadas: <AlertTriangle />,
  concluidas: <CheckCircle2 />,
};

/**
 * Alternador de views; a view vai para ?view=... (compartilhável). Fecha o drawer ao trocar. No celular as views não
 * cabem: a faixa rola de lado com a borda esmaecida e a view atual (marcada com data-active) fica sempre à vista.
 */
export function TaskViewSwitcher({ view }: { view: TaskView }) {
  const { navigate } = useTaskUrl();
  return (
    <ScrollRow className="-mx-4 px-4 pb-1 md:mx-0 md:px-0">
      <SegmentedControl
        aria-label="Visualização das tarefas"
        value={view}
        onChange={(next) => navigate({ view: next, tarefa: null, mes: null })}
        options={TASK_VIEWS.map((v) => ({ value: v, label: <span data-active={v === view ? "true" : undefined}>{TASK_VIEW_LABELS[v]}</span>, icon: ICONS[v] }))}
        className="shrink-0 [&>button]:min-h-[40px] md:[&>button]:min-h-0"
      />
    </ScrollRow>
  );
}
