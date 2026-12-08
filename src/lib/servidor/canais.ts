import "server-only";
import { and, desc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import type { BancoDeDados } from "@/db";
import { agentesWhatsapp, contasInstagram, conversas, mensagensWhatsapp, negociosImoveis, postsInstagram } from "@/db/schema";
import { NOME_INTENCAO } from "@/lib/atendimento";

/**
 * Os canais da empresa em números, para o assistente do painel: WhatsApp (conversas, intenções,
 * quem espera resposta), Instagram (posts e métricas) e de onde vêm os negócios do funil.
 * Só lê, sempre de uma empresa.
 */

const desde = (agora: Date, dias: number) => new Date(agora.getTime() - dias * 86_400_000);

export async function resumoWhatsapp(db: BancoDeDados, empresaId: string, dias = 30, agora = new Date()) {
  const inicio = desde(agora, dias);
  const [agente] = await db
    .select({ modo: agentesWhatsapp.modo, numero: agentesWhatsapp.numeroExibicao, conectado: sql<boolean>`(${agentesWhatsapp.phoneNumberId} is not null and ${agentesWhatsapp.tokenCifrado} is not null)` })
    .from(agentesWhatsapp)
    .where(eq(agentesWhatsapp.empresaId, empresaId));
  const doCanal = and(eq(conversas.empresaId, empresaId), eq(conversas.canal, "whatsapp"));
  const [totais] = await db
    .select({
      falaramNoPeriodo: sql<number>`count(*) filter (where ${conversas.ultimaEntradaEm} >= ${inicio.toISOString()})::int`,
      novasNoPeriodo: sql<number>`count(*) filter (where ${conversas.criadoEm} >= ${inicio.toISOString()})::int`,
      abertas: sql<number>`count(*) filter (where ${conversas.status} <> 'encerrada')::int`,
      esperandoEquipe: sql<number>`count(*) filter (where ${conversas.status} = 'humano')::int`,
      naoLidas: sql<number>`coalesce(sum(${conversas.naoLidas}), 0)::int`,
    })
    .from(conversas)
    .where(doCanal);
  const mensagens = await db
    .select({ autor: mensagensWhatsapp.autor, status: mensagensWhatsapp.status, quantidade: sql<number>`count(*)::int` })
    .from(mensagensWhatsapp)
    .innerJoin(conversas, eq(conversas.id, mensagensWhatsapp.conversaId))
    .where(and(eq(mensagensWhatsapp.empresaId, empresaId), eq(conversas.canal, "whatsapp"), gte(mensagensWhatsapp.criadoEm, inicio)))
    .groupBy(mensagensWhatsapp.autor, mensagensWhatsapp.status);
  const soma = (f: (m: (typeof mensagens)[number]) => boolean) => mensagens.filter(f).reduce((s, m) => s + m.quantidade, 0);
  const intencoes = await db
    .select({ intencao: conversas.intencao, quantidade: sql<number>`count(*)::int` })
    .from(conversas)
    .where(and(doCanal, gte(conversas.ultimaEntradaEm, inicio)))
    .groupBy(conversas.intencao)
    .orderBy(desc(sql`count(*)`));
  const recentes = await db
    .select({
      nome: conversas.nome,
      status: conversas.status,
      intencao: conversas.intencao,
      resumo: conversas.resumo,
      motivoDaEquipe: conversas.motivoHumano,
      naoLidas: conversas.naoLidas,
      ultimaMensagemDoCliente: conversas.ultimaEntradaEm,
    })
    .from(conversas)
    .where(and(doCanal, gte(conversas.ultimaEntradaEm, inicio)))
    .orderBy(desc(conversas.ultimaEntradaEm))
    .limit(25);
  return {
    dias,
    conectado: !!agente?.conectado,
    modoDoAtendente: agente?.modo ?? null,
    numero: agente?.numero ?? null,
    ...totais,
    mensagensDeClientes: soma((m) => m.autor === "cliente"),
    respostasDoAtendente: soma((m) => m.autor === "agente" && ["enviada", "entregue", "lida"].includes(m.status)),
    respostasDaEquipe: soma((m) => m.autor === "humano"),
    respostasParaAprovar: soma((m) => m.status === "rascunho"),
    falhasDeEnvio: soma((m) => m.status === "falhou"),
    porIntencao: intencoes.map((i) => ({ intencao: i.intencao ? (NOME_INTENCAO[i.intencao] ?? i.intencao) : "Ainda não anotada", conversas: i.quantidade })),
    conversasRecentes: recentes.map((c) => ({ ...c, intencao: c.intencao ? (NOME_INTENCAO[c.intencao] ?? c.intencao) : null })),
  };
}

export async function resumoInstagram(db: BancoDeDados, empresaId: string, dias = 90, agora = new Date()) {
  const inicio = desde(agora, dias);
  const [conta] = await db.select({ canal: contasInstagram.canalNome }).from(contasInstagram).where(eq(contasInstagram.empresaId, empresaId));
  const porSituacao = await db
    .select({ situacao: postsInstagram.situacao, quantidade: sql<number>`count(*)::int` })
    .from(postsInstagram)
    .where(and(eq(postsInstagram.empresaId, empresaId), gte(postsInstagram.criadoEm, inicio)))
    .groupBy(postsInstagram.situacao);
  const publicados = await db
    .select({
      tema: postsInstagram.tema,
      objetivo: postsInstagram.objetivo,
      formato: postsInstagram.formato,
      publicadoEm: postsInstagram.publicadoEm,
      metricas: postsInstagram.metricas,
      gancho: sql<string | null>`${postsInstagram.conteudo}->>'gancho'`,
    })
    .from(postsInstagram)
    .where(and(eq(postsInstagram.empresaId, empresaId), isNotNull(postsInstagram.publicadoEm), gte(postsInstagram.publicadoEm, inicio)))
    .orderBy(desc(postsInstagram.publicadoEm))
    .limit(60);
  const agendados = await db
    .select({ tema: postsInstagram.tema, agendadoPara: postsInstagram.agendadoPara, situacao: postsInstagram.situacao })
    .from(postsInstagram)
    .where(and(eq(postsInstagram.empresaId, empresaId), isNull(postsInstagram.publicadoEm), gte(postsInstagram.agendadoPara, agora)))
    .orderBy(postsInstagram.agendadoPara)
    .limit(15);
  const total = (k: "visualizacoes" | "alcance" | "curtidas" | "comentarios" | "salvos" | "compartilhamentos") =>
    publicados.reduce((s, p) => s + (p.metricas?.[k] ?? 0), 0);
  const ranking = publicados
    .filter((p) => p.metricas)
    .slice()
    .sort((a, b) => (b.metricas?.visualizacoes ?? 0) - (a.metricas?.visualizacoes ?? 0));
  return {
    dias,
    ligado: !!conta,
    conta: conta?.canal ?? null,
    postsPorSituacao: porSituacao,
    publicadosNoPeriodo: publicados.length,
    totais: { visualizacoes: total("visualizacoes"), alcance: total("alcance"), curtidas: total("curtidas"), comentarios: total("comentarios"), salvos: total("salvos"), compartilhamentos: total("compartilhamentos") },
    porFormato: Object.values(
      publicados.reduce<Record<string, { formato: string; posts: number; visualizacoes: number }>>((m, p) => {
        const f = (m[p.formato] ??= { formato: p.formato, posts: 0, visualizacoes: 0 });
        f.posts += 1;
        f.visualizacoes += p.metricas?.visualizacoes ?? 0;
        return m;
      }, {}),
    ),
    melhores: ranking.slice(0, 5),
    piores: ranking.length > 5 ? ranking.slice(-3) : [],
    proximosAgendados: agendados,
  };
}

/** De onde vêm os negócios do funil e quanto cada origem converte. */
export async function origemDosNegocios(db: BancoDeDados, empresaId: string, dias = 90, agora = new Date()) {
  const inicio = desde(agora, dias);
  const linhas = await db
    .select({
      origem: sql<string>`coalesce(nullif(trim(${negociosImoveis.origem}), ''), 'Não informada')`,
      criados: sql<number>`count(*)::int`,
      abertos: sql<number>`count(*) filter (where ${negociosImoveis.etapa} in ('lead','atendimento','visita','proposta'))::int`,
      fechados: sql<number>`count(*) filter (where ${negociosImoveis.etapa} = 'fechado')::int`,
      perdidos: sql<number>`count(*) filter (where ${negociosImoveis.etapa} = 'perdido')::int`,
      valorFechado: sql<number>`coalesce(sum(${negociosImoveis.valorCentavos}) filter (where ${negociosImoveis.etapa} = 'fechado'), 0)::bigint`,
      diasAteFecharMedio: sql<number | null>`round(avg(${negociosImoveis.fechadoEm} - ${negociosImoveis.criadoEm}::date) filter (where ${negociosImoveis.etapa} = 'fechado'))::int`,
      parados7Dias: sql<number>`count(*) filter (where ${negociosImoveis.etapa} in ('lead','atendimento') and ${negociosImoveis.etapaDesde} < ${desde(agora, 7).toISOString()})::int`,
    })
    .from(negociosImoveis)
    .where(and(eq(negociosImoveis.empresaId, empresaId), isNull(negociosImoveis.excluidoEm), gte(negociosImoveis.criadoEm, inicio)))
    .groupBy(sql`1`)
    .orderBy(desc(sql`count(*)`));
  return {
    dias,
    origens: linhas.map((l) => ({
      ...l,
      valorFechado: Number(l.valorFechado),
      conversaoPcm: l.fechados + l.perdidos ? Math.round((l.fechados / (l.fechados + l.perdidos)) * 100_000) : null,
    })),
  };
}
