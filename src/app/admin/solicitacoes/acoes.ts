"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { obterDb } from "@/db";
import type { EstadoForm } from "@/lib/estado-form";
import { exigirSuperadmin } from "@/lib/servidor/acesso";
import { registrarAuditoria } from "@/lib/servidor/auditoria";
import { ErroSolicitacao, mudarStatus, organizar, responderComoEquipe } from "@/lib/servidor/solicitacoes";
import { esquemaMensagem } from "@/lib/solicitacoes";
import { errosPorCampo, formParaObjeto } from "@/lib/validacao";

/** Ações da equipe sobre uma solicitação. Só equipe Urutau (superadmin); tudo fica na auditoria. */

const atualizar = (id: string) => {
  revalidatePath(`/admin/solicitacoes/${id}`);
  revalidatePath("/admin/solicitacoes");
};
const falha = (e: unknown, valores?: Record<string, string>): EstadoForm => ({
  erros: { _: e instanceof ErroSolicitacao ? e.message : "Não deu para salvar. Tente de novo." },
  valores,
});

export async function responderAcao(id: string, _: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const eu = await exigirSuperadmin();
  const valores = formParaObjeto(fd);
  const r = esquemaMensagem.safeParse(valores);
  if (!r.success) return { erros: errosPorCampo(r.error), valores };
  const interna = valores.interna === "on";
  try {
    const feito = await responderComoEquipe(obterDb(), { id, usuarioId: eu.id, texto: r.data.texto, interna, pedirResposta: !interna && valores.pedirResposta === "on" });
    await registrarAuditoria(obterDb(), { usuarioId: eu.id, ator: "admin", acao: interna ? "solicitacao.nota" : "solicitacao.responder", entidade: "solicitacao", entidadeId: id, dados: { status: feito.status } });
  } catch (e) {
    return falha(e, valores);
  }
  atualizar(id);
  return { ok: interna ? "Nota interna salva." : "Resposta enviada ao cliente." };
}

const esquemaStatus = z.object({
  status: z.enum(["nova", "em_analise", "aguardando_cliente", "planejada", "em_andamento", "concluida", "recusada"]),
  motivo: z.string().trim().max(2000).optional(),
});

export async function mudarStatusAcao(id: string, _: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const eu = await exigirSuperadmin();
  const valores = formParaObjeto(fd);
  const r = esquemaStatus.safeParse(valores);
  if (!r.success) return { erros: errosPorCampo(r.error), valores };
  if (r.data.status === "recusada" && !r.data.motivo) return { erros: { motivo: "Diga ao cliente por que não vai ser feita." }, valores };
  try {
    const feito = await mudarStatus(obterDb(), { id, usuarioId: eu.id, status: r.data.status, motivo: r.data.motivo });
    if (!feito.mudou) return { ok: "O status já era esse." };
    await registrarAuditoria(obterDb(), { usuarioId: eu.id, ator: "admin", acao: "solicitacao.status", entidade: "solicitacao", entidadeId: id, dados: { status: r.data.status } });
  } catch (e) {
    return falha(e, valores);
  }
  atualizar(id);
  return { ok: "Status atualizado. O cliente vê a mudança no painel." };
}

const esquemaOrganizar = z.object({
  responsavelId: z.union([z.literal(""), z.string().uuid()]),
  prioridade: z.enum(["baixa", "normal", "alta"]),
});

export async function organizarAcao(id: string, _: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const eu = await exigirSuperadmin();
  const valores = formParaObjeto(fd);
  const r = esquemaOrganizar.safeParse(valores);
  if (!r.success) return { erros: errosPorCampo(r.error), valores };
  try {
    const feito = await organizar(obterDb(), { id, usuarioId: eu.id, responsavelId: r.data.responsavelId || null, prioridade: r.data.prioridade });
    if (!feito.mudou) return { ok: "Nada mudou." };
    await registrarAuditoria(obterDb(), { usuarioId: eu.id, ator: "admin", acao: "solicitacao.organizar", entidade: "solicitacao", entidadeId: id, dados: r.data });
  } catch (e) {
    return falha(e, valores);
  }
  atualizar(id);
  return { ok: "Salvo." };
}
