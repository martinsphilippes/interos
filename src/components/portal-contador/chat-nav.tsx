import Link from "next/link";
import { MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { BATCHES_PATH, CHAT_PATH, CHAT_SETTINGS_PATH, CHAT_TEMPLATES_PATH } from "./chat-path";
import { ViewNav } from "./page-nav";

const PARTS = [
  { key: "conversas", label: "Conversas", href: CHAT_PATH },
  { key: "envios", label: "Envios", href: BATCHES_PATH },
  { key: "modelos", label: "Modelos", href: CHAT_TEMPLATES_PATH },
  { key: "ajustes", label: "Ajustes", href: CHAT_SETTINGS_PATH },
] as const;

/** As partes do ConnectInter. Os ajustes são só do responsável. */
export function ChatNav({ active, settings, className }: { active: (typeof PARTS)[number]["key"]; settings: boolean; className?: string }) {
  return <ViewNav label="ConnectInter" className={className} views={PARTS.filter((p) => p.key !== "ajustes" || settings).map((p) => ({ ...p, active: p.key === active }))} />;
}

/** Sem número ligado não há o que mostrar: leva o responsável aos ajustes e diz aos outros a quem pedir. */
export function NoNumber({ settings }: { settings: boolean }) {
  return (
    <EmptyState
      icon={<MessagesSquare />}
      title="Ligue o WhatsApp do escritório"
      description={settings ? "A equipe toda responde pelo mesmo número, cada conversa com o cliente dela e com quem cuida. O aplicativo do celular continua funcionando." : "O responsável pelo escritório liga o número em Ajustes. A partir daí, as conversas aparecem aqui."}
      action={
        settings ? (
          <Button asChild>
            <Link href={CHAT_SETTINGS_PATH}>Ligar um número</Link>
          </Button>
        ) : undefined
      }
    />
  );
}
