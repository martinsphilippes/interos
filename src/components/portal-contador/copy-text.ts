import { toast } from "@/components/ui/toast";

export async function copyText(text: string, message: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message);
  } catch {
    toast.error("O navegador não deixou copiar. Selecione o texto e copie.");
  }
}
