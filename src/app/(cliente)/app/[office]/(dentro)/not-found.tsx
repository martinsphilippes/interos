import { SearchX } from "lucide-react";
import { AppHomeLink } from "@/components/client-app/home-link";
import { Nothing } from "@/components/client-app/ui";

/** 404 do app: o documento saiu, o pedido foi retirado ou o endereço está errado. */
export default function AppNotFound() {
  return (
    <Nothing as="h1" icon={<SearchX />} title="Isto não está mais aqui" description="O escritório pode ter retirado ou trocado este item.">
      <AppHomeLink />
    </Nothing>
  );
}
