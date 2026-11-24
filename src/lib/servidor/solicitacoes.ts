import "server-only";
import { type SQL, and, asc, desc, eq, gt, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { BancoDeDados } from "@/db";
import {
  type PrioridadeSolicitacao,
  type StatusSolicitacao,
  type TipoSolicitacao,
  anexosSolicitacao,
  clientesUrutau,
  empresas,
  mensagensSolicitacao,
  solicitacoes,
  usuarios,
} from "@/db/schema";
import { type AnexoEnviado, STATUS_ABERTOS, statusDepoisDaRespostaDoCliente, textoMudancaStatus } from "@/lib/solicitacoes";

/**
 * Solicitações no banco. Duas portas:
 * - cliente (painel): tudo filtrado pela empresa; notas internas nunca saem daqui;
 * - equipe (Central): vê todas, muda status, atribui, anota.
 * Quem chama confere o acesso (membro da empresa no painel; superadmin na Central).
 */

type Tx = Parameters<Parameters<BancoDeDados["transaction"]>[0]>[0];

export class ErroSolicitacao extends Error {}

async function gravarAnexos(tx: Tx, empresaId: string, solicitacaoId: string, mensagemId: string | null, usuarioId: string, anexos: AnexoEnviado[]) {
  if (!anexos.length) return;
  await tx.insert(anexosSolicitacao).values(
    anexos.map((a) => ({ empresaId, solicitacaoId, mensagemId, nome: a.nome, tipo: a.tipo, tamanho: a.tamanho, url: a.url, caminho: a.caminho, enviadoPor: usuarioId })),
  );
}

// ─── Lado do cliente ─────────────────────────────────────────────────────────

export async function criarSolicitacao(
  db: BancoDeDados,
  d: { empresaId: string; usuarioId: string; tipo: TipoSolicitacao; titulo: string; descricao: string; anexos: AnexoEnviado[] },
) {
  return db.transaction(async (tx) => {
    const [s] = await tx
      .insert(solicitacoes)
      .values({ empresaId: d.empresaId, tipo: d.tipo, titulo: d.titulo, descricao: d.descricao, criadoPor: d.usuarioId })
      .returning({ id: solicitacoes.id, numero: solicitacoes.numero });
    await gravarAnexos(tx, d.empresaId, s.id, null, d.usuarioId, d.anexos);
    return s;
  });
}

/** Pedidos da empresa, com quantas mensagens da equipe o cliente ainda não viu. */
export async function listarDaEmpresa(db: BancoDeDados, empresaId: string) {
  const naoLidas = sql<number>`(select count(*)::int from ${mensagensSolicitacao} m
    where m.solicitacao_id = ${solicitacoes.id} and m.interna = false and m.autor <> 'cliente' and m.criado_em > ${solicitacoes.vistaPeloClienteEm})`;
  return db
    .select({
      id: solicitacoes.id,
      numero: solicitacoes.numero,
      tipo: solicitacoes.tipo,
      titulo: solicitacoes.titulo,
      status: solicitacoes.status,
      ultimaAtividadeEm: solicitacoes.ultimaAtividadeEm,
      criadoEm: solicitacoes.criadoEm,
      naoLidas,
    })
    .from(solicitacoes)
    .where(eq(solicitacoes.empresaId, empresaId))
    .orderBy(desc(solicitacoes.ultimaAtividadeEm));
}

/** Para o menu do painel: pedidos com resposta nova da equipe. */
export async function contarNovidadesDoCliente(db: BancoDeDados, empresaId: string): Promise<number> {
  const [{ n }] = await db
    .select({ n: sql<number>`count(distinct ${solicitacoes.id})::int` })
    .from(solicitacoes)
    .innerJoin(mensagensSolicitacao, eq(mensagensSolicitacao.solicitacaoId, solicitacoes.id))
    .where(
      and(
        eq(solicitacoes.empresaId, empresaId),
        eq(mensagensSolicitacao.interna, false),
        sql`${mensagensSolicitacao.autor} <> 'cliente'`,
        gt(mensagensSolicitacao.criadoEm, solicitacoes.vistaPeloClienteEm),
      ),
    );
  return n;
}

async function anexosDe(db: BancoDeDados, solicitacaoId: string) {
  return db
    .select({ id: anexosSolicitacao.id, mensagemId: anexosSolicitacao.mensagemId, nome: anexosSolicitacao.nome, tipo: anexosSolicitacao.tipo, tamanho: anexosSolicitacao.tamanho })
    .from(anexosSolicitacao)
    .where(eq(anexosSolicitacao.solicitacaoId, solicitacaoId))
    .orderBy(asc(anexosSolicitacao.criadoEm));
}

async function mensagensDe(db: BancoDeDados, solicitacaoId: string, comInternas: boolean) {
  return db
    .select({
      id: mensagensSolicitacao.id,
      autor: mensagensSolicitacao.autor,
      autorNome: usuarios.nome,
      texto: mensagensSolicitacao.texto,
      interna: mensagensSolicitacao.interna,
      criadoEm: mensagensSolicitacao.criadoEm,
    })
    .from(mensagensSolicitacao)
    .leftJoin(usuarios, eq(usuarios.id, mensagensSolicitacao.autorId))
    .where(and(eq(mensagensSolicitacao.solicitacaoId, solicitacaoId), comInternas ? undefined : eq(mensagensSolicitacao.interna, false)))
    .orderBy(asc(mensagensSolicitacao.criadoEm));
}

/** Um pedido visto pelo cliente: só se for da empresa dele, sem notas internas nem dados da equipe além do nome. */
export async function obterParaCliente(db: BancoDeDados, empresaId: string, id: string) {
  const [s] = await db
    .select({
      id: solicitacoes.id,
      numero: solicitacoes.numero,
      tipo: solicitacoes.tipo,
      titulo: solicitacoes.titulo,
      descricao: solicitacoes.descricao,
      status: solicitacoes.status,
      criadoEm: solicitacoes.criadoEm,
      vistaPeloClienteEm: solicitacoes.vistaPeloClienteEm,
      autorNome: usuarios.nome,
    })
    .from(solicitacoes)
    .leftJoin(usuarios, eq(usuarios.id, solicitacoes.criadoPor))
    .where(and(eq(solicitacoes.id, id), eq(solicitacoes.empresaId, empresaId)))
    .limit(1);
  if (!s) return null;
  const [mensagens, anexos] = await Promise.all([mensagensDe(db, id, false), anexosDe(db, id)]);
  // Anexo de nota interna não aparece para o cliente.
  const visiveis = new Set(mensagens.map((m) => m.id));
  return { ...s, mensagens, anexos: anexos.filter((a) => !a.mensagemId || visiveis.has(a.mensagemId)) };
}

export async function marcarVistaPeloCliente(db: BancoDeDados, empresaId: string, id: string) {
  await db.update(solicitacoes).set({ vistaPeloClienteEm: sql`now()` }).where(and(eq(solicitacoes.id, id), eq(solicitacoes.empresaId, empresaId)));
}

/** O cliente responde. Se a equipe esperava por ele (ou o pedido estava fechado), volta para análise. */
export async function responderComoCliente(db: BancoDeDados, d: { empresaId: string; id: string; usuarioId: string; texto: string; anexos: AnexoEnviado[] }) {
  return db.transaction(async (tx) => {
    const [s] = await tx
      .select({ status: solicitacoes.status })
      .from(solicitacoes)
      .where(and(eq(solicitacoes.id, d.id), eq(solicitacoes.empresaId, d.empresaId)))
      .for("update");
    if (!s) throw new ErroSolicitacao("Solicitação não encontrada.");
    const [m] = await tx
      .insert(mensagensSolicitacao)
      .values({ empresaId: d.empresaId, solicitacaoId: d.id, autor: "cliente", autorId: d.usuarioId, texto: d.texto })
      .returning({ id: mensagensSolicitacao.id });
    await gravarAnexos(tx, d.empresaId, d.id, m.id, d.usuarioId, d.anexos);
    const novo = statusDepoisDaRespostaDoCliente(s.status);
    if (novo !== s.status)
      await tx.insert(mensagensSolicitacao).values({ empresaId: d.empresaId, solicitacaoId: d.id, autor: "sistema", texto: textoMudancaStatus(s.status, novo) });
    await tx
      .update(solicitacoes)
      .set({ status: novo, ultimaAtividadeEm: sql`now()`, vistaPeloClienteEm: sql`now()`, ...(novo !== s.status ? { concluidaEm: null } : {}) })
      .where(eq(solicitacoes.id, d.id));
    return { status: novo };
  });
}

/** Anexo para download. Devolve a empresa dele, para quem chama conferir o acesso. */
export async function obterAnexo(db: BancoDeDados, anexoId: string) {
  const [a] = await db
    .select({ empresaId: anexosSolicitacao.empresaId, nome: anexosSolicitacao.nome, tipo: anexosSolicitacao.tipo, url: anexosSolicitacao.url, interna: mensagensSolicitacao.interna })
    .from(anexosSolicitacao)
    .leftJoin(mensagensSolicitacao, eq(mensagensSolicitacao.id, anexosSolicitacao.mensagemId))
    .where(eq(anexosSolicitacao.id, anexoId))
    .limit(1);
  return a ? { ...a, interna: a.interna ?? false } : null;
}

// ─── Lado da equipe (Central) ────────────────────────────────────────────────

export interface FiltroSolicitacoes {
  status?: StatusSolicitacao | "abertas" | "todas";
  tipo?: TipoSolicitacao;
  empresaId?: string;
  responsavelId?: string | "ninguem";
  busca?: string;
}

const responsavel = alias(usuarios, "responsavel");

export async function listarParaEquipe(db: BancoDeDados, f: FiltroSolicitacoes = {}) {
  const filtros: (SQL | undefined)[] = [];
  const status = f.status ?? "abertas";
  if (status === "abertas") filtros.push(inArray(solicitacoes.status, STATUS_ABERTOS));
  else if (status !== "todas") filtros.push(eq(solicitacoes.status, status));
  if (f.tipo) filtros.push(eq(solicitacoes.tipo, f.tipo));
  if (f.empresaId) filtros.push(eq(solicitacoes.empresaId, f.empresaId));
  if (f.responsavelId === "ninguem") filtros.push(isNull(solicitacoes.responsavelId));
  else if (f.responsavelId) filtros.push(eq(solicitacoes.responsavelId, f.responsavelId));
  const busca = f.busca?.trim();
  if (busca) {
    const termo = `%${busca.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const numero = /^#?\d+$/.test(busca) ? Number(busca.replace("#", "")) : null;
    filtros.push(or(ilike(solicitacoes.titulo, termo), ilike(solicitacoes.descricao, termo), ilike(empresas.nome, termo), numero ? eq(solicitacoes.numero, numero) : undefined));
  }
  const naoLidas = sql<number>`(select count(*)::int from ${mensagensSolicitacao} m
    where m.solicitacao_id = ${solicitacoes.id} and m.autor = 'cliente'
    and m.criado_em > coalesce(${solicitacoes.vistaPelaEquipeEm}, 'epoch'::timestamptz))`;
  return db
    .select({
      id: solicitacoes.id,
      numero: solicitacoes.numero,
      tipo: solicitacoes.tipo,
      titulo: solicitacoes.titulo,
      status: solicitacoes.status,
      prioridade: solicitacoes.prioridade,
      empresaId: solicitacoes.empresaId,
      empresa: empresas.nome,
      responsavelId: solicitacoes.responsavelId,
      responsavel: responsavel.nome,
      criadoEm: solicitacoes.criadoEm,
      ultimaAtividadeEm: solicitacoes.ultimaAtividadeEm,
      nova: sql<boolean>`${solicitacoes.vistaPelaEquipeEm} is null`,
      naoLidas,
    })
    .from(solicitacoes)
    .innerJoin(empresas, eq(empresas.id, solicitacoes.empresaId))
    .leftJoin(responsavel, eq(responsavel.id, solicitacoes.responsavelId))
    .where(and(...filtros))
    .orderBy(sql`case ${solicitacoes.prioridade} when 'alta' then 0 when 'normal' then 1 else 2 end`, desc(solicitacoes.ultimaAtividadeEm))
    .limit(300);
}
export type SolicitacaoDaLista = Awaited<ReturnType<typeof listarParaEquipe>>[number];

/** Para o menu da Central: nunca vistas pela equipe + com resposta nova do cliente. */
export async function contarNovidadesDaEquipe(db: BancoDeDados): Promise<number> {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(solicitacoes)
    .where(
      or(
        isNull(solicitacoes.vistaPelaEquipeEm),
        sql`exists (select 1 from ${mensagensSolicitacao} m where m.solicitacao_id = ${solicitacoes.id} and m.autor = 'cliente' and m.criado_em > ${solicitacoes.vistaPelaEquipeEm})`,
      ),
    );
  return n;
}

/** Um pedido na Central: tudo, inclusive notas internas, e de quem é (empresa e cliente da Central). */
export async function obterParaEquipe(db: BancoDeDados, id: string) {
  const [s] = await db
    .select({
      solicitacao: solicitacoes,
      empresa: { id: empresas.id, nome: empresas.nome, perfil: empresas.perfil, cidade: empresas.cidade },
      autorNome: usuarios.nome,
      autorEmail: usuarios.email,
    })
    .from(solicitacoes)
    .innerJoin(empresas, eq(empresas.id, solicitacoes.empresaId))
    .leftJoin(usuarios, eq(usuarios.id, solicitacoes.criadoPor))
    .where(eq(solicitacoes.id, id))
    .limit(1);
  if (!s) return null;
  const [mensagens, anexos, clienteCentral] = await Promise.all([
    mensagensDe(db, id, true),
    anexosDe(db, id),
    db
      .select({ id: clientesUrutau.id, nome: clientesUrutau.nome })
      .from(clientesUrutau)
      .where(and(eq(clientesUrutau.empresaId, s.empresa.id), isNull(clientesUrutau.excluidoEm)))
      .limit(1),
  ]);
  return { ...s, mensagens, anexos, clienteCentral: clienteCentral[0] ?? null };
}

export async function marcarVistaPelaEquipe(db: BancoDeDados, id: string) {
  await db.update(solicitacoes).set({ vistaPelaEquipeEm: sql`now()` }).where(eq(solicitacoes.id, id));
}

/**
 * A equipe responde. Nota interna não muda nada para o cliente.
 * `pedirResposta` = é uma pergunta ao cliente: o status vira "esperando o cliente".
 */
export async function responderComoEquipe(
  db: BancoDeDados,
  d: { id: string; usuarioId: string; texto: string; interna: boolean; pedirResposta: boolean; anexos?: AnexoEnviado[] },
) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select({ empresaId: solicitacoes.empresaId, status: solicitacoes.status }).from(solicitacoes).where(eq(solicitacoes.id, d.id)).for("update");
    if (!s) throw new ErroSolicitacao("Solicitação não encontrada.");
    const [m] = await tx
      .insert(mensagensSolicitacao)
      .values({ empresaId: s.empresaId, solicitacaoId: d.id, autor: "equipe", autorId: d.usuarioId, texto: d.texto, interna: d.interna })
      .returning({ id: mensagensSolicitacao.id });
    await gravarAnexos(tx, s.empresaId, d.id, m.id, d.usuarioId, d.anexos ?? []);
    let status = s.status;
    if (!d.interna && d.pedirResposta && s.status !== "aguardando_cliente") {
      status = "aguardando_cliente";
      await tx.insert(mensagensSolicitacao).values({ empresaId: s.empresaId, solicitacaoId: d.id, autor: "sistema", texto: textoMudancaStatus(s.status, status) });
    } else if (!d.interna && s.status === "nova") {
      // Primeira resposta da equipe: o pedido passa a estar em análise.
      status = "em_analise";
      await tx.insert(mensagensSolicitacao).values({ empresaId: s.empresaId, solicitacaoId: d.id, autor: "sistema", texto: textoMudancaStatus(s.status, status) });
    }
    await tx
      .update(solicitacoes)
      .set({ status, vistaPelaEquipeEm: sql`now()`, ...(d.interna ? {} : { ultimaAtividadeEm: sql`now()` }) })
      .where(eq(solicitacoes.id, d.id));
    return { status };
  });
}

/** Muda o status e deixa o histórico (visível para o cliente). */
export async function mudarStatus(db: BancoDeDados, d: { id: string; usuarioId: string; status: StatusSolicitacao; motivo?: string }) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select({ empresaId: solicitacoes.empresaId, status: solicitacoes.status }).from(solicitacoes).where(eq(solicitacoes.id, d.id)).for("update");
    if (!s) throw new ErroSolicitacao("Solicitação não encontrada.");
    if (s.status === d.status) return { mudou: false };
    const motivo = d.motivo?.trim();
    await tx.insert(mensagensSolicitacao).values({
      empresaId: s.empresaId,
      solicitacaoId: d.id,
      autor: "sistema",
      autorId: d.usuarioId,
      texto: `${textoMudancaStatus(s.status, d.status)}${motivo ? `\n${motivo}` : ""}`,
    });
    const fechou = d.status === "concluida" || d.status === "recusada";
    await tx
      .update(solicitacoes)
      .set({ status: d.status, ultimaAtividadeEm: sql`now()`, vistaPelaEquipeEm: sql`now()`, concluidaEm: fechou ? sql`now()` : null })
      .where(eq(solicitacoes.id, d.id));
    return { mudou: true };
  });
}

/** Responsável e prioridade: ficam no histórico como nota interna (o cliente não vê). */
export async function organizar(db: BancoDeDados, d: { id: string; usuarioId: string; responsavelId: string | null; prioridade: PrioridadeSolicitacao }) {
  return db.transaction(async (tx) => {
    const [s] = await tx
      .select({ empresaId: solicitacoes.empresaId, responsavelId: solicitacoes.responsavelId, prioridade: solicitacoes.prioridade })
      .from(solicitacoes)
      .where(eq(solicitacoes.id, d.id))
      .for("update");
    if (!s) throw new ErroSolicitacao("Solicitação não encontrada.");
    const mudancas: string[] = [];
    if (s.responsavelId !== d.responsavelId) {
      const [p] = d.responsavelId ? await tx.select({ nome: usuarios.nome, superadmin: usuarios.superadmin }).from(usuarios).where(eq(usuarios.id, d.responsavelId)) : [];
      if (d.responsavelId && !p?.superadmin) throw new ErroSolicitacao("O responsável tem de ser da equipe Urutau.");
      mudancas.push(`Responsável: ${p?.nome ?? "ninguém"}`);
    }
    if (s.prioridade !== d.prioridade) mudancas.push(`Prioridade: ${d.prioridade}`);
    if (!mudancas.length) return { mudou: false };
    await tx.insert(mensagensSolicitacao).values({ empresaId: s.empresaId, solicitacaoId: d.id, autor: "sistema", autorId: d.usuarioId, texto: mudancas.join(" · "), interna: true });
    await tx.update(solicitacoes).set({ responsavelId: d.responsavelId, prioridade: d.prioridade, vistaPelaEquipeEm: sql`now()` }).where(eq(solicitacoes.id, d.id));
    return { mudou: true };
  });
}

/** Resumo para a Visão geral da Central: abertas por status e as que ninguém pegou. */
export async function resumoParaEquipe(db: BancoDeDados) {
  const linhas = await db
    .select({ status: solicitacoes.status, n: sql<number>`count(*)::int`, semResponsavel: sql<number>`count(*) filter (where ${solicitacoes.responsavelId} is null)::int` })
    .from(solicitacoes)
    .where(inArray(solicitacoes.status, STATUS_ABERTOS))
    .groupBy(solicitacoes.status);
  return {
    abertas: linhas.reduce((s, l) => s + l.n, 0),
    porStatus: Object.fromEntries(linhas.map((l) => [l.status, l.n])) as Partial<Record<StatusSolicitacao, number>>,
    semResponsavel: linhas.reduce((s, l) => s + l.semResponsavel, 0),
  };
}

const ABRE_NO_NAVEGADOR = /^(image\/(jpeg|png|webp|gif)|application\/pdf|video\/(mp4|quicktime)|text\/plain)$/;

/**
 * Entrega um anexo já autorizado por quem chamou: busca no Blob pelo servidor (o endereço não vai
 * para o navegador) e devolve com cabeçalhos que impedem o arquivo de rodar como página.
 */
export async function respostaDoAnexo(a: { url: string; nome: string; tipo: string }): Promise<Response> {
  const origem = await fetch(a.url, { cache: "no-store" });
  if (!origem.ok || !origem.body) return new Response("Arquivo indisponível.", { status: 502 });
  const inline = ABRE_NO_NAVEGADOR.test(a.tipo);
  const ascii = a.nome.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(origem.body, {
    headers: {
      "Content-Type": a.tipo,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.nome)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
