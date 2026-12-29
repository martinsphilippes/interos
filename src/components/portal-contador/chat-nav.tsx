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
