"use client";

import * as React from "react";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ForgotPasswordDialog } from "@/components/auth/forgot-password-dialog";

/**
 * Troca de senha do Portal do Contador: o mesmo fluxo oficial da equipe interna (e-mail do Supabase Auth com o link de
 * `/redefinir-senha`). Nenhuma senha passa pelo servidor do Interos; ao entrar pelo link, as outras sessões caem.
 */
export function ChangePasswordButton({ email }: { email: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <KeyRound />
        Trocar senha
      </Button>
      <ForgotPasswordDialog open={open} onOpenChange={setOpen} initialEmail={email} />
    </>
  );
}
