import Link from "next/link";
import { SearchX } from "lucide-react";
import { PORTAL_HOME } from "@/domain/partners/redirects";
import { PageContainer } from "@/components/layout/page-container";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/** 404 do Portal do Contador: dentro do shell do portal, com volta à Visão geral (nunca ao shell interno). */
export default function PortalContadorNotFound() {
  return (
    <PageContainer size="narrow">
      <Card>
        <CardContent>
          <EmptyState
            icon={<SearchX />}
            title="Página não encontrada"
            description="O endereço não existe no Portal do Contador ou não está disponível para o seu escritório."
            action={
              <Button asChild>
                <Link href={PORTAL_HOME}>Ir para a Visão geral</Link>
              </Button>
            }
          />
        </CardContent>
      </Card>
    </PageContainer>
  );
}
