"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, FileKey2, KeyRound, PlugZap, ShieldCheck, Trash2, Upload } from "lucide-react";
import { generateBradescoHomologCertificateAction, removeBradescoCertificateAction, saveBradescoPixKeyAction, testBradescoConnectionAction, uploadBradescoCertificateAction } from "@/server/integrations/bradesco/actions";
import { BANK_TOKEN_API_LABELS } from "@/domain/banking";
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
          {/* Sem `accept`: no iPad/iPhone o filtro por extensão (.pfx, .p12, .key) deixa os arquivos acinzentados e não
              dá para escolher. O servidor confere o arquivo de qualquer jeito. */}
          <Input id="bradesco-cert" name="certificado" type="file" required />
        </FormField>
        {pair ? (
          <FormField label="Chave privada (.key)" htmlFor="bradesco-key">
            <Input id="bradesco-key" name="chave" type="file" required />
          </FormField>
        ) : null}
        <FormField label={pair ? "Senha da chave (se tiver)" : "Senha do certificado"} htmlFor="bradesco-pass">
          {/* Sem `required`: a senha é conferida no servidor, que explica antes quando o arquivo é só a parte pública. */}
          <Input id="bradesco-pass" name="senha" type="password" autoComplete="new-password" />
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

/**
 * Baixa a parte pública para cadastrar no Bradesco. O portal pede o ".cer em base64" (o X.509 em Base-64, com as linhas
 * BEGIN/END CERTIFICATE): é o mesmo conteúdo do PEM, só com o final .cer. Não é segredo.
 */
export function BradescoPublicCertificateDownload({ pem, fileName }: { pem: string; fileName: string }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([pem], { type: "application/x-x509-ca-cert" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Button variant="secondary" size="sm" onClick={download}>
      <Download aria-hidden /> Baixar a parte pública (.cer)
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

/** «Testar conexão»: pede o token de cada API ao Bradesco com o certificado gravado. */
export function BradescoTestConnection() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const run = () =>
    startTransition(async () => {
      const r = await testBradescoConnectionAction();
      if (!r.ok) return void toast.error(r.error);
      const failed = r.data.results.filter((x) => !x.ok);
      if (failed.length === 0) toast.success(`O Bradesco aceitou: ${r.data.results.map((x) => BANK_TOKEN_API_LABELS[x.api]).join(" e ")}`);
      else toast.error(failed.map((x) => `${BANK_TOKEN_API_LABELS[x.api]}: ${x.message}`).join(" "));
      router.refresh();
    });
  return (
    <Button variant="secondary" size="sm" onClick={run} loading={pending}>
      <PlugZap aria-hidden /> Testar conexão
    </Button>
  );
}

/**
 * Certificado autoassinado para a HOMOLOGAÇÃO, gerado no servidor (para quem não tem o arquivo nem um computador com
 * openssl): razão social + CNPJ no nome, como o Bradesco pede. A chave fica cifrada no INTEROS; baixa-se só a parte
 * pública para gerar a credencial no portal do banco.
 */
export function BradescoHomologCertificateForm({ hasCertificate }: { hasCertificate: boolean }) {
  const router = useRouter();
  const [legalName, setLegalName] = React.useState("");
  const [cnpj, setCnpj] = React.useState("");
  const [months, setMonths] = React.useState("12");
  const [confirm, setConfirm] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const generate = () =>
    startTransition(async () => {
      const r = await generateBradescoHomologCertificateAction({ legalName, cnpj, months: Number(months) });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Certificado de homologação gerado: ${r.data.subject}`);
      setConfirm(false);
      router.refresh();
    });
  const ready = legalName.trim().length >= 3 && cnpj.replace(/\D/g, "").length === 14;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-3">
      <p className="flex items-center gap-2 font-medium">
        <FileKey2 className="size-4" aria-hidden /> Não tem o arquivo do certificado? Gere um de homologação aqui
      </p>
      <p className="text-xs text-muted">
        O Bradesco aceita, na homologação, certificado autoassinado com a razão social e o CNPJ no nome. O INTEROS gera o par, guarda a chave cifrada e você baixa a parte pública (.cer em base64, o arquivo que o portal pede) para gerar a credencial no portal do banco. A credencial fica presa ao certificado: com um certificado novo, gere credenciais novas e atualize o Client ID e o Secret na Vercel.
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_200px_140px]">
        <FormField label="Razão social" htmlFor="bradesco-gen-nome">
          <Input id="bradesco-gen-nome" value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Ex.: Intercert Tecnologia Ltda" autoComplete="off" />
        </FormField>
        <FormField label="CNPJ" htmlFor="bradesco-gen-cnpj">
          <Input id="bradesco-gen-cnpj" value={cnpj} onChange={(e) => setCnpj(e.target.value)} inputMode="numeric" placeholder="00.000.000/0000-00" autoComplete="off" />
        </FormField>
        <FormField label="Validade (meses)" htmlFor="bradesco-gen-meses">
          <Input id="bradesco-gen-meses" type="number" min={3} max={36} value={months} onChange={(e) => setMonths(e.target.value)} />
        </FormField>
      </div>
      <div>
        <Button variant="outline" onClick={() => (hasCertificate ? setConfirm(true) : generate())} loading={pending && !confirm} disabled={!ready}>
          <FileKey2 aria-hidden /> Gerar certificado de homologação
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Trocar o certificado atual por um gerado?"
        description="O certificado gravado neste ambiente será substituído. A credencial do Bradesco precisará ser gerada de novo com a parte pública do novo certificado."
        confirmLabel="Gerar e substituir"
        destructive
        onConfirm={async () => generate()}
      />
    </div>
  );
}
