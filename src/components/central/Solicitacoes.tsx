"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Erro } from "@/components/Campos";
import type { EstadoForm } from "@/lib/estado-form";

type Acao = (e: EstadoForm, fd: FormData) => Promise<EstadoForm>;
type Opcao = { id: string; nome: string };

function Ok({ msg }: { msg?: string }) {
  return msg ? (
    <p role="status" className="text-[13px] text-suave">
      {msg}
    </p>
  ) : null;
}

/** Resposta ao cliente, pergunta (pede resposta) ou nota interna (o cliente não vê). */
export function FormResposta({ acao }: { acao: Acao }) {
  const [estado, enviar, pendente] = useActionState(acao, {});
  const [interna, setInterna] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (estado.ok) ref.current?.reset();
    if (estado.ok) setInterna(false);
  }, [estado]);
  return (
    <form ref={ref} action={enviar} className={`space-y-2 rounded-xl p-4 ${interna ? "bg-aviso-fundo" : "bg-superficie"}`}>
      <label className="block text-[13px] font-semibold" htmlFor="texto-resposta">
        {interna ? "Nota interna (só a equipe vê)" : "Responder ao cliente"}
      </label>
      <textarea id="texto-resposta" name="texto" required maxLength={5000} rows={4} className="campo" defaultValue={estado.ok ? "" : estado.valores?.texto} />
      <div className="flex flex-wrap items-center gap-4 text-[13px]">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" name="interna" checked={interna} onChange={(e) => setInterna(e.target.checked)} /> Nota interna
        </label>
        {!interna && (
          <label className="flex items-center gap-1.5">
            <input type="checkbox" name="pedirResposta" /> É uma pergunta (fica esperando o cliente)
          </label>
        )}
        <button className="btn-central ml-auto" disabled={pendente}>
          {pendente ? "…" : interna ? "Salvar nota" : "Enviar"}
        </button>
      </div>
      <Erro msg={estado.erros?.texto ?? estado.erros?._} />
      <Ok msg={estado.ok} />
    </form>
  );
}

export function FormStatus({ acao, atual, opcoes }: { acao: Acao; atual: string; opcoes: Opcao[] }) {
  const [estado, enviar, pendente] = useActionState(acao, {});
  const [status, setStatus] = useState(atual);
  useEffect(() => setStatus(atual), [atual]);
  return (
    <form action={enviar} className="space-y-2">
      <select name="status" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="campo">
        {opcoes.map((o) => (
          <option key={o.id} value={o.id}>
            {o.nome}
          </option>
        ))}
      </select>
      {status !== atual && (
        <textarea
          name="motivo"
          rows={2}
          maxLength={2000}
          placeholder={status === "recusada" ? "Por que não vai ser feita (o cliente lê)" : "Recado para o cliente (opcional)"}
          className="campo"
        />
      )}
      <button className="btn-secundario w-full" disabled={pendente || status === atual}>
        {pendente ? "…" : "Mudar status"}
      </button>
      <Erro msg={estado.erros?.motivo ?? estado.erros?.status ?? estado.erros?._} />
      <Ok msg={estado.ok} />
    </form>
  );
}

export function FormOrganizar({ acao, equipe, responsavelId, prioridade }: { acao: Acao; equipe: Opcao[]; responsavelId: string | null; prioridade: string }) {
  const [estado, enviar, pendente] = useActionState(acao, {});
  return (
    <form action={enviar} className="space-y-2">
      <label className="block text-[12px] text-suave" htmlFor="org-resp">
        Responsável
      </label>
      <select id="org-resp" name="responsavelId" defaultValue={responsavelId ?? ""} className="campo">
        <option value="">Ninguém ainda</option>
        {equipe.map((p) => (
          <option key={p.id} value={p.id}>
            {p.nome}
          </option>
        ))}
      </select>
      <label className="block text-[12px] text-suave" htmlFor="org-prio">
        Prioridade
      </label>
      <select id="org-prio" name="prioridade" defaultValue={prioridade} className="campo">
        <option value="baixa">Baixa</option>
        <option value="normal">Normal</option>
        <option value="alta">Alta</option>
      </select>
      <button className="btn-secundario w-full" disabled={pendente}>
        {pendente ? "…" : "Salvar"}
      </button>
      <Erro msg={estado.erros?._} />
      <Ok msg={estado.ok} />
    </form>
  );
}
