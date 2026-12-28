"use client";

/** Peças que as telas do AppInter dividem entre si e com o DriveInter e o TaskInter. */
import { MessageCircle } from "lucide-react";
import { CLIENT_ACCESS_LABELS, docStatus, type AppStatus, type ClientAccess } from "@/domain/partners/client-app-office";
import type { DriveFile } from "@/domain/partners/office-drive";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

const TONES: Record<AppStatus["tone"], BadgeProps["variant"]> = { bom: "success", espera: "warning", atrasado: "danger", neutro: "outline" };

export function StatusBadge({ status }: { status: AppStatus }) {
  return (
    <Badge size="sm" variant={TONES[status.tone]}>
      {status.text}
    </Badge>
  );
}

/** O que o cliente já fez com o documento: abriu, pagou. */
export function DocBadges({ file, today }: { file: Pick<DriveFile, "fromClient" | "app">; today: string }) {
  return docStatus(file, today).map((s) => <StatusBadge key={s.text} status={s} />);
}

/** Só aparece quando ninguém do cliente entrou no app ainda: o que for mandado por lá não será lido. */
export function AccessBadge({ access }: { access: ClientAccess }) {
  return access === "usa" ? null : (
    <Badge size="sm" variant="muted">
      {CLIENT_ACCESS_LABELS[access]}
    </Badge>
  );
}

/** Conversa do WhatsApp com a mensagem já escrita. */
export function WhatsAppLink({ href, label, children, className, onOpen, size = "sm", primary }: { href: string; label?: string; children: React.ReactNode; className?: string; onOpen?: () => void; size?: "sm" | "md"; primary?: boolean }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label} onClick={onOpen} className={cn(buttonVariants({ size, variant: primary ? "primary" : "outline" }), className)}>
      <MessageCircle /> {children}
    </a>
  );
}

/**
 * Abre uma aba e a leva ao endereço que a ação devolver. A aba nasce no clique: aberta só depois da resposta, o navegador
 * a bloquearia. Se bloquear mesmo assim, `blocked` recebe o endereço.
 */
export async function openTab(address: () => Promise<string | null>, blocked: (url: string) => void = () => undefined): Promise<void> {
  const tab = window.open("about:blank", "_blank");
  if (tab) tab.opener = null;
  let url: string | null = null;
  try {
    url = await address();
  } finally {
    if (tab && url) tab.location.href = url;
    else tab?.close();
  }
  if (!tab && url) blocked(url);
}

/** Gaveta de leitura: o foco fica nela, e não no primeiro botão, que apareceria destacado ao abrir por um aviso. */
export function focusPanel(e: Event): void {
  e.preventDefault();
  (e.target as HTMLElement).focus();
}
