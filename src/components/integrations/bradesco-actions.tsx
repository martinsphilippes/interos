"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, KeyRound, ShieldCheck, Trash2, Upload } from "lucide-react";
import { removeBradescoCertificateAction, saveBradescoPixKeyAction, uploadBradescoCertificateAction } from "@/server/integrations/bradesco/actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

/**
 * Envio do certificado digital do Bradesco: .pfx/.p12 com a senha, ou o par .crt/.cer/.pem + .key. O arquivo vai
 * direto para o servidor (Server Action), que confere e grava cifrado; nada fica no navegador depois do envio.
 */
export function BradescoCertificateForm({ hasCertificate }: { hasCertificate: boolean }) {
  const router = useRouter();
  const formRef = React.useRef<HTMLFormElement>(null);
  const [pair, setPair] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(async () => {
      const r = await uploadBradescoCertificateAction(data);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Certificado gravado: ${r.data.subject}`);
      formRef.current?.reset();
      router.refresh();
    });
  };
  return (
    <form ref={formRef} onSubmit={submit} className="flex flex-col gap-3" autoComplete="off">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={pair ? "Certificado (.crt, .cer ou .pem)" : "Certificado (.pfx ou .p12)"} htmlFor="bradesco-cert">
          <Input id="bradesco-cert" name="certificado" type="file" accept={pair ? ".crt,.cer,.pem" : ".pfx,.p12"} required />
        </FormField>
        {pair ? (
          <FormField label="Chave privada (.key)" htmlFor="bradesco-key">
            <Input id="bradesco-key" name="chave" type="file" accept=".key,.pem" required />
          </FormField>
        ) : null}
        <FormField label={pair ? "Senha da chave (se tiver)" : "Senha do certificado"} htmlFor="bradesco-pass">
          <Input id="bradesco-pass" name="senha" type="password" autoComplete="new-password" required={!pair} />
        </FormField>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={pending}>
          <Upload aria-hidden /> {hasCertificate ? "Trocar o certificado" : "Enviar o certificado"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setPair((v) => !v)} disabled={pending}>
          {pair ? "Tenho o arquivo .pfx" : "Tenho o par .crt e .key"}
        </Button>
      </div>
      <p className="text-xs text-muted">O arquivo e a senha são conferidos e guardados cifrados no servidor; a chave privada nunca é mostrada de volta.</p>
    </form>
  );
}

/** Remover o certificado do ambiente em uso (com confirmação). */
export function BradescoRemoveCertificate() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Trash2 aria-hidden /> Remover
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Remover o certificado do Bradesco?"
        description="O INTEROS apaga o certificado deste ambiente. Sem ele, o banco não aceita nenhuma chamada até um novo ser enviado."
        confirmLabel="Remover"
        destructive
        onConfirm={async () => {
          const r = await removeBradescoCertificateAction();
          if (!r.ok) return void toast.error(r.error);
          toast.success("Certificado removido");
          router.refresh();
        }}
      />
    </>
  );
}

/** Baixa a parte pública (.pem) para cadastrar no Bradesco. Não é segredo. */
export function BradescoPublicCertificateDownload({ pem, fileName }: { pem: string; fileName: string }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([pem], { type: "application/x-pem-file" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Button variant="secondary" size="sm" onClick={download}>
      <Download aria-hidden /> Baixar a parte pública (.pem)
    </Button>
  );
}

/** Chave Pix que recebe (CPF, CNPJ, e-mail, telefone ou aleatória). */
export function BradescoPixKeyForm({ current }: { current?: string }) {
  const router = useRouter();
  const [value, setValue] = React.useState(current ?? "");
  const [pending, startTransition] = React.useTransition();
  const save = () =>
    startTransition(async () => {
      const r = await saveBradescoPixKeyAction({ value });
      if (!r.ok) return void toast.error(r.error);
      setValue(r.data.value);
      toast.success("Chave Pix salva");
      router.refresh();
    });
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <FormField label="Chave Pix da conta Bradesco" htmlFor="bradesco-pix" className="flex-1">
        <Input id="bradesco-pix" value={value} onChange={(e) => setValue(e.target.value)} placeholder="CNPJ, e-mail, +55… ou chave aleatória" autoComplete="off" />
      </FormField>
      <Button onClick={save} loading={pending} disabled={!value.trim() || value.trim() === current}>
        <KeyRound aria-hidden /> Salvar chave
      </Button>
    </div>
  );
}

/** Selo do certificado gravado (abre ou não abre). */
export function CertificateSeal({ opens }: { opens: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted">
      <ShieldCheck className="size-3.5" aria-hidden /> {opens ? "Guardado cifrado no servidor" : "Gravado, mas não abre com a chave atual do cofre"}
    </span>
  );
}
