import "server-only";
import { and, asc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { BancoDeDados } from "@/db";
import { empresaUsuarios, negociosImoveis, vendas, vendedores } from "@/db/schema";
import { type Data, type Mes, diasNoMes, intervaloDoMes, mesDe, somarDias } from "@/lib/datas";
import { registrarAuditoria } from "./auditoria";

/**
 * CRM: quem vende, quanto vendeu no mês, quanto falta para a meta, quanto ganha de comissão e
 * quanto tempo leva para fechar um negócio do funil. Serve para qualquer ramo.
 */

export class ErroVendedor extends Error {}

export interface DadosVendedor {
  nome: string;
  /** Login do vendedor, quando ele também entra no painel (só vê os próprios números). */
  usuarioId: string | null;
  /** 1% = 1.000 */
  comissaoPcm: number;
  metaMesCentavos: number | null;
  ativo: boolean;
}

export async function listarVendedores(db: BancoDeDados, empresaId: string, o: { soAtivos?: boolean } = {}) {
  return db
    .select()
    .from(vendedores)
    .where(and(eq(vendedores.empresaId, empresaId), o.soAtivos ? eq(vendedores.ativo, true) : undefined))
    .orderBy(asc(vendedores.nome));
}

/** null passa (venda sem vendedor); um id de outra empresa não. */
export async function vendedorDaEmpresa(db: BancoDeDados, empresaId: string, id: string | null) {
  if (!id) return true;
  const [v] = await db.select({ id: vendedores.id }).from(vendedores).where(and(eq(vendedores.id, id), eq(vendedores.empresaId, empresaId)));
  return !!v;
}

/** O vendedor ligado ao login da pessoa nesta empresa (para o colaborador ver só o dele). */
export async function vendedorDoUsuario(db: BancoDeDados, empresaId: string, usuarioId: string) {
  const [v] = await db
    .select({ id: vendedores.id })
    .from(vendedores)
    .where(and(eq(vendedores.empresaId, empresaId), eq(vendedores.usuarioId, usuarioId)))
    .limit(1);
  return v?.id ?? null;
}

export async function salvarVendedor(db: BancoDeDados, empresaId: string, usuarioId: string, id: string | null, d: DadosVendedor) {
  if (d.nome.trim().length < 2) throw new ErroVendedor("Informe o nome do vendedor.");
  if (d.usuarioId) {
    const [m] = await db
      .select({ u: empresaUsuarios.usuarioId })
      .from(empresaUsuarios)
      .where(and(eq(empresaUsuarios.empresaId, empresaId), eq(empresaUsuarios.usuarioId, d.usuarioId)));
    if (!m) throw new ErroVendedor("Esse login não é desta empresa.");
    const [outro] = await db
      .select({ id: vendedores.id, nome: vendedores.nome })
      .from(vendedores)
      .where(and(eq(vendedores.empresaId, empresaId), eq(vendedores.usuarioId, d.usuarioId)));
    if (outro && outro.id !== id) throw new ErroVendedor(`Esse login já é de ${outro.nome}.`);
  }
  const dados = { ...d, nome: d.nome.trim().slice(0, 80) };
  if (id) {
    const [v] = await db
      .update(vendedores)
      .set({ ...dados, atualizadoEm: new Date() })
      .where(and(eq(vendedores.id, id), eq(vendedores.empresaId, empresaId)))
      .returning({ id: vendedores.id });
    if (!v) throw new ErroVendedor("Vendedor não encontrado.");
    await registrarAuditoria(db, { empresaId, usuarioId, ator: "usuario", acao: "vendedor.editar", entidade: "vendedor", entidadeId: id, dados: { comissaoPcm: d.comissaoPcm, meta: d.metaMesCentavos, ativo: d.ativo } });
    return v.id;
  }
  const [v] = await db.insert(vendedores).values({ ...dados, empresaId }).returning({ id: vendedores.id });
  await registrarAuditoria(db, { empresaId, usuarioId, ator: "usuario", acao: "vendedor.criar", entidade: "vendedor", entidadeId: v.id });
  return v.id;
}

export interface Desempenho {
  /** null = vendas e negócios sem vendedor. */
  vendedorId: string | null;
  nome: string;
  ativo: boolean;
  usuarioId: string | null;
  comissaoPcm: number;
  vendidoCentavos: number;
  vendas: number;
  comissaoCentavos: number;
  metaCentavos: number | null;
  faltaCentavos: number | null;
  /** 0–100+ */
  metaPct: number | null;
  /** Quanto precisa vender por dia, nos dias que sobram do mês, para bater a meta. Só no mês corrente. */
  porDiaCentavos: number | null;
  negociosAbertos: number;
  fechadosMes: number;
  perdidosMes: number;
  /** Fechados ÷ decididos (fechados + perdidos) no mês. */
  conversaoPct: number | null;
  /** Média de dias entre entrar no funil e fechar, nos últimos 90 dias. */
  diasParaFechar: number | null;
  fechados90d: number;
}

const ABERTAS = sql`('lead', 'atendimento', 'visita', 'proposta')`;

export async function desempenhoVendedores(db: BancoDeDados, empresaId: string, mes: Mes, hoje: Data): Promise<Desempenho[]> {
  const { inicio, fim } = intervaloDoMes(mes);
  const desde90 = somarDias(hoje, -90);
  const [lista, porVendas, porNegocios, ciclo] = await Promise.all([
    listarVendedores(db, empresaId),
    db
      .select({
        vendedorId: vendas.vendedorId,
        total: sql<number>`coalesce(sum(${vendas.valorCentavos}), 0)::bigint`.mapWith(Number),
        n: sql<number>`count(*)::int`,
      })
      .from(vendas)
      .where(and(eq(vendas.empresaId, empresaId), isNull(vendas.excluidoEm), gte(vendas.data, inicio), lt(vendas.data, fim)))
      .groupBy(vendas.vendedorId),
    db
      .select({
        vendedorId: negociosImoveis.vendedorId,
        abertos: sql<number>`(count(*) filter (where ${negociosImoveis.etapa} in ${ABERTAS}))::int`,
        fechados: sql<number>`(count(*) filter (where ${negociosImoveis.etapa} = 'fechado' and ${negociosImoveis.fechadoEm} >= ${inicio}::date and ${negociosImoveis.fechadoEm} < ${fim}::date))::int`,
        perdidos: sql<number>`(count(*) filter (where ${negociosImoveis.etapa} = 'perdido' and ${negociosImoveis.etapaDesde} >= ${inicio}::date and ${negociosImoveis.etapaDesde} < ${fim}::date))::int`,
      })
      .from(negociosImoveis)
      .where(and(eq(negociosImoveis.empresaId, empresaId), isNull(negociosImoveis.excluidoEm)))
      .groupBy(negociosImoveis.vendedorId),
    db
      .select({
        vendedorId: negociosImoveis.vendedorId,
        dias: sql<number | null>`avg(${negociosImoveis.fechadoEm} - (${negociosImoveis.criadoEm} at time zone 'America/Sao_Paulo')::date)::float`,
        n: sql<number>`count(*)::int`,
      })
      .from(negociosImoveis)
      .where(and(eq(negociosImoveis.empresaId, empresaId), isNull(negociosImoveis.excluidoEm), eq(negociosImoveis.etapa, "fechado"), gte(negociosImoveis.fechadoEm, desde90)))
      .groupBy(negociosImoveis.vendedorId),
  ]);
  const chave = (id: string | null) => id ?? "-";
  const mapa = <T extends { vendedorId: string | null }>(l: T[]) => new Map(l.map((x) => [chave(x.vendedorId), x]));
  const v = mapa(porVendas);
  const n = mapa(porNegocios);
  const c = mapa(ciclo);
  const corrente = mesDe(hoje) === mes;
  const diasRestantes = corrente ? diasNoMes(mes) - Number(hoje.slice(8)) + 1 : 0;

  const montar = (id: string | null, nome: string, extra: { ativo: boolean; usuarioId: string | null; comissaoPcm: number; meta: number | null }): Desempenho => {
    const k = chave(id);
    const vendido = v.get(k)?.total ?? 0;
    const fechados = n.get(k)?.fechados ?? 0;
    const perdidos = n.get(k)?.perdidos ?? 0;
    const falta = extra.meta != null ? Math.max(0, extra.meta - vendido) : null;
    return {
      vendedorId: id,
      nome,
      ativo: extra.ativo,
      usuarioId: extra.usuarioId,
      comissaoPcm: extra.comissaoPcm,
      vendidoCentavos: vendido,
      vendas: v.get(k)?.n ?? 0,
      comissaoCentavos: Math.round((vendido * extra.comissaoPcm) / 100_000),
      metaCentavos: extra.meta,
      faltaCentavos: falta,
      metaPct: extra.meta ? Math.round((vendido / extra.meta) * 100) : null,
      porDiaCentavos: falta && diasRestantes > 0 ? Math.ceil(falta / diasRestantes) : null,
      negociosAbertos: n.get(k)?.abertos ?? 0,
      fechadosMes: fechados,
      perdidosMes: perdidos,
      conversaoPct: fechados + perdidos ? Math.round((fechados / (fechados + perdidos)) * 100) : null,
      diasParaFechar: c.get(k)?.dias != null ? Math.round(c.get(k)!.dias! * 10) / 10 : null,
      fechados90d: c.get(k)?.n ?? 0,
    };
  };

  const linhas = lista.map((x) => montar(x.id, x.nome, { ativo: x.ativo, usuarioId: x.usuarioId, comissaoPcm: x.comissaoPcm, meta: x.metaMesCentavos }));
  const semVendedor = montar(null, "Sem vendedor", { ativo: true, usuarioId: null, comissaoPcm: 0, meta: null });
  // Inativo sem nada no mês some da lista; "sem vendedor" só aparece se tiver venda ou negócio.
  const visiveis = linhas.filter((l) => l.ativo || l.vendas || l.negociosAbertos || l.fechadosMes);
  if (semVendedor.vendas || semVendedor.negociosAbertos || semVendedor.fechadosMes || semVendedor.perdidosMes) visiveis.push(semVendedor);
  return visiveis.sort((a, b) => (a.vendedorId ? 0 : 1) - (b.vendedorId ? 0 : 1) || b.vendidoCentavos - a.vendidoCentavos);
}
