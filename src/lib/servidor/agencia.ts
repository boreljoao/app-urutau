import "server-only";
import { type AnyColumn, and, asc, eq, gte, isNull, lt, ne, sql } from "drizzle-orm";
import type { BancoDeDados } from "@/db";
import {
  type Empresa,
  clientesUrutau,
  cobrancaItens,
  cobrancas,
  contratoItens,
  contratos,
  custosUrutau,
  ganhos,
  parametrosCentral,
  usuarios,
} from "@/db/schema";
import {
  type ContratoDaAgencia,
  type ItemDaAgencia,
  clientesPorServico,
  custoValeNoMes,
  margem,
  previsaoDeReceita,
  recorrenciaDoMes,
  restanteDoContrato,
  situacaoCobranca,
} from "@/lib/agencia";
import { calcularImpostoMes, type Series } from "@/lib/calculos/impostos";
import { NOME_SERVICO_URUTAU, itemNoMes, mensalidadeNoMes, ultimoMesDoContrato } from "@/lib/contratos-urutau";
import { type Data, type Mes, intervaloDoMes, mesDe, somarMeses, ultimosMeses } from "@/lib/datas";
import { carregarTabelasFiscais, empresaFiscal } from "./fiscal";

/**
 * A agência no painel: os números da Urutau lidos da Central (clientes, contratos, cobranças e
 * custos), sem digitar nada de novo. Só agregados e listas de clientes: comissão de cada pessoa
 * e a divisão entre os sócios continuam só na Central.
 *
 * Só UMA empresa lê esses dados: a que está em parametros_central.empresa_urutau_id. Outra
 * empresa com o ramo agência não vê nada da Central.
 */

export const CHAVE_EMPRESA_URUTAU = "empresa_urutau_id";

type Tx = Parameters<Parameters<BancoDeDados["transaction"]>[0]>[0];

export async function empresaDaUrutau(db: BancoDeDados | Tx): Promise<string | null> {
  const [linha] = await db.select({ valor: parametrosCentral.valor }).from(parametrosCentral).where(eq(parametrosCentral.chave, CHAVE_EMPRESA_URUTAU)).limit(1);
  return linha?.valor || null;
}

/** Marca qual empresa do painel é a Urutau (feito uma vez, pelo script de criação). */
export async function ligarEmpresaDaUrutau(db: BancoDeDados | Tx, empresaId: string) {
  await db
    .insert(parametrosCentral)
    .values({ chave: CHAVE_EMPRESA_URUTAU, valor: empresaId })
    .onConflictDoUpdate({ target: parametrosCentral.chave, set: { valor: empresaId } });
}

export const ehEmpresaDaUrutau = async (db: BancoDeDados, empresaId: string) => (await empresaDaUrutau(db)) === empresaId;

const soma = (col: AnyColumn) => sql<number>`coalesce(sum(${col}), 0)::bigint`.mapWith(Number);

async function carregarContratos(db: BancoDeDados) {
  const [lista, itens] = await Promise.all([db.select().from(contratos), db.select().from(contratoItens)]);
  const contratosCalc: ContratoDaAgencia[] = lista.map((c) => ({
    id: c.id,
    clienteId: c.clienteId,
    status: c.status,
    inicio: c.inicio,
    meses: c.meses,
    descontoPcm: c.descontoPcm,
    descontoMeses: c.descontoMeses,
    encerradoEm: c.encerradoEm,
  }));
  const itensCalc: ItemDaAgencia[] = itens.map((i) => ({
    id: i.id,
    contratoId: i.contratoId,
    servico: i.servico,
    tipo: i.tipo,
    recorrencia: i.recorrencia,
    valorCentavos: i.valorCentavos,
    custoCentavos: i.custoCentavos,
    inicio: i.inicio,
    ate: i.ate,
    valorPromocionalCentavos: i.valorPromocionalCentavos,
    mesesPromocao: i.mesesPromocao,
  }));
  return { lista, contratosCalc, itensCalc };
}

async function custosAtivos(db: BancoDeDados) {
  return db
    .select({ custo: custosUrutau, cliente: clientesUrutau.nome })
    .from(custosUrutau)
    .leftJoin(clientesUrutau, eq(clientesUrutau.id, custosUrutau.clienteId))
    .where(isNull(custosUrutau.excluidoEm))
    .orderBy(asc(custosUrutau.descricao));
}

/** Por mês: faturado (competência), recebido e comissões (data do pagamento), custo dos serviços (competência). */
async function seriesDaCentral(db: BancoDeDados, de: Mes, ate: Mes) {
  const inicio = intervaloDoMes(de).inicio;
  const fim = intervaloDoMes(ate).fim;
  const mesComp = sql<string>`to_char(${cobrancas.competencia}, 'YYYY-MM')`;
  const mesPago = sql<string>`to_char(${cobrancas.pagoEm}, 'YYYY-MM')`;
  const naoCancelada = ne(cobrancas.status, "cancelada");
  const pagaNoPeriodo = and(eq(cobrancas.status, "pago"), gte(cobrancas.pagoEm, inicio), lt(cobrancas.pagoEm, fim));
  const [faturado, recebido, comissoes, custoServicos] = await Promise.all([
    db
      .select({ mes: mesComp, v: soma(cobrancas.valorCentavos) })
      .from(cobrancas)
      .where(and(naoCancelada, gte(cobrancas.competencia, inicio), lt(cobrancas.competencia, fim)))
      .groupBy(mesComp),
    db.select({ mes: mesPago, v: soma(cobrancas.valorPagoCentavos) }).from(cobrancas).where(pagaNoPeriodo).groupBy(mesPago),
    db.select({ mes: mesPago, v: soma(ganhos.valorCentavos) }).from(ganhos).innerJoin(cobrancas, eq(cobrancas.id, ganhos.cobrancaId)).where(pagaNoPeriodo).groupBy(mesPago),
    db
      .select({ mes: mesComp, v: soma(cobrancaItens.custoCentavos) })
      .from(cobrancaItens)
      .innerJoin(cobrancas, eq(cobrancas.id, cobrancaItens.cobrancaId))
      .where(and(naoCancelada, gte(cobrancas.competencia, inicio), lt(cobrancas.competencia, fim)))
      .groupBy(mesComp),
  ]);
  const mapa = (linhas: { mes: string; v: number }[]) => new Map(linhas.map((l) => [l.mes, l.v]));
  return { faturado: mapa(faturado), recebido: mapa(recebido), comissoes: mapa(comissoes), custoServicos: mapa(custoServicos) };
}

/** Tudo o que a Visão geral da agência mostra para o mês. */
export async function painelAgencia(db: BancoDeDados, mes: Mes, hoje: Data) {
  const meses = ultimosMeses(mes, 12);
  const [{ lista, contratosCalc, itensCalc }, custos, series, clientes, doMes, atrasadas] = await Promise.all([
    carregarContratos(db),
    custosAtivos(db),
    seriesDaCentral(db, meses[0], mes),
    db.select({ id: clientesUrutau.id, nome: clientesUrutau.nome }).from(clientesUrutau),
    db
      .select({ status: cobrancas.status, vencimento: cobrancas.vencimento, valor: cobrancas.valorCentavos, valorPago: cobrancas.valorPagoCentavos })
      .from(cobrancas)
      .where(eq(cobrancas.competencia, `${mes}-01`)),
    cobrancasEmAtraso(db, hoje),
  ]);
  const nomeDe = new Map(clientes.map((c) => [c.id, c.nome]));
  const custoEmpresaDe = (m: Mes) => custos.filter((c) => custoValeNoMes(c.custo, m)).reduce((s, c) => s + c.custo.valorCentavos, 0);

  const rec = recorrenciaDoMes(contratosCalc, itensCalc, mes);
  const recebido = series.recebido.get(mes) ?? 0;
  const comissoes = series.comissoes.get(mes) ?? 0;
  const custoEmpresa = custoEmpresaDe(mes);
  const custoServicos = series.custoServicos.get(mes) ?? 0;
  const custosTotal = custoEmpresa + custoServicos;

  const situacoes = doMes.map((c) => ({ ...c, situacao: situacaoCobranca(c, hoje) }));
  const somaDe = (s: string) => situacoes.filter((c) => c.situacao === s);
  const pagas = somaDe("paga");
  const aVencer = somaDe("a_vencer");
  const atrasadasMes = somaDe("atrasada");

  const porCategoria = new Map<string, number>();
  for (const c of custos) if (custoValeNoMes(c.custo, mes)) porCategoria.set(c.custo.categoria, (porCategoria.get(c.custo.categoria) ?? 0) + c.custo.valorCentavos);

  return {
    mes,
    recorrencia: { ...rec, vencendo: rec.vencendo.map((v) => ({ ...v, cliente: nomeDe.get(v.clienteId) ?? "" })) },
    servicos: clientesPorServico(contratosCalc, itensCalc, mes),
    faturado: series.faturado.get(mes) ?? 0,
    recebido,
    comissoes,
    custos: { empresa: custoEmpresa, servicos: custoServicos, total: custosTotal, porCategoria: [...porCategoria.entries()].sort((a, b) => b[1] - a[1]) },
    margem: margem(recebido, custosTotal, comissoes),
    cobrancasMes: {
      total: situacoes.filter((c) => c.situacao !== "cancelada").reduce((s, c) => s + c.valor, 0),
      pagas: { n: pagas.length, valor: pagas.reduce((s, c) => s + (c.valorPago ?? c.valor), 0) },
      aVencer: { n: aVencer.length, valor: aVencer.reduce((s, c) => s + c.valor, 0) },
      atrasadas: { n: atrasadasMes.length, valor: atrasadasMes.reduce((s, c) => s + c.valor, 0) },
    },
    // Todas as vencidas e não pagas, de qualquer mês: é o que a Urutau tem para cobrar hoje.
    atrasadas,
    serie: meses.map((m) => {
      const fat = series.faturado.get(m) ?? 0;
      const rcb = series.recebido.get(m) ?? 0;
      const cst = custoEmpresaDe(m) + (series.custoServicos.get(m) ?? 0);
      const com = series.comissoes.get(m) ?? 0;
      return { mes: m, faturado: fat, recebido: rcb, custos: cst + com, margem: rcb - cst - com };
    }),
    temDados: lista.length > 0,
  };
}
export type PainelAgencia = Awaited<ReturnType<typeof painelAgencia>>;

/** Cobranças vencidas e não pagas, com o telefone para cobrar pelo WhatsApp. */
export async function cobrancasEmAtraso(db: BancoDeDados, hoje: Data) {
  return db
    .select({
      id: cobrancas.id,
      competencia: cobrancas.competencia,
      vencimento: cobrancas.vencimento,
      valor: cobrancas.valorCentavos,
      clienteId: clientesUrutau.id,
      cliente: clientesUrutau.nome,
      telefone: clientesUrutau.telefone,
    })
    .from(cobrancas)
    .innerJoin(contratos, eq(contratos.id, cobrancas.contratoId))
    .innerJoin(clientesUrutau, eq(clientesUrutau.id, contratos.clienteId))
    .where(and(eq(cobrancas.status, "a_receber"), lt(cobrancas.vencimento, hoje)))
    .orderBy(asc(cobrancas.vencimento));
}

/** Cobranças do mês (pela competência) e as atrasadas de meses anteriores. */
export async function cobrancasAgencia(db: BancoDeDados, mes: Mes, hoje: Data) {
  const linhas = await db
    .select({
      id: cobrancas.id,
      competencia: cobrancas.competencia,
      vencimento: cobrancas.vencimento,
      valor: cobrancas.valorCentavos,
      status: cobrancas.status,
      pagoEm: cobrancas.pagoEm,
      valorPago: cobrancas.valorPagoCentavos,
      clienteId: clientesUrutau.id,
      cliente: clientesUrutau.nome,
      telefone: clientesUrutau.telefone,
    })
    .from(cobrancas)
    .innerJoin(contratos, eq(contratos.id, cobrancas.contratoId))
    .innerJoin(clientesUrutau, eq(clientesUrutau.id, contratos.clienteId))
    .where(
      sql`${cobrancas.competencia} = ${`${mes}-01`} or (${cobrancas.status} = 'a_receber' and ${cobrancas.vencimento} < ${hoje} and ${cobrancas.competencia} < ${`${mes}-01`})`,
    )
    .orderBy(asc(cobrancas.vencimento), asc(clientesUrutau.nome));
  return linhas.map((c) => ({ ...c, situacao: situacaoCobranca(c, hoje), doMes: mesDe(c.competencia) === mes }));
}

/** Clientes da Central com o que cada um contrata hoje, a mensalidade do mês e quanto está em atraso. */
export async function clientesAgencia(db: BancoDeDados, mes: Mes, hoje: Data) {
  const [clientes, { contratosCalc, itensCalc }, atrasos] = await Promise.all([
    db.select().from(clientesUrutau).where(isNull(clientesUrutau.excluidoEm)).orderBy(asc(clientesUrutau.nome)),
    carregarContratos(db),
    cobrancasEmAtraso(db, hoje),
  ]);
  return clientes
    .map((c) => {
      const deles = contratosCalc.filter((k) => k.clienteId === c.id);
      const ativos = deles.filter((k) => k.status === "ativo");
      // Serviço do cliente = cobrado neste mês (mensal em vigor, ou projeto avulso deste mês).
      const itensAtivos = itensCalc.filter((i) => ativos.some((k) => k.id === i.contratoId && itemNoMes(k, i, mes)));
      const atraso = atrasos.filter((a) => a.clienteId === c.id);
      return {
        id: c.id,
        nome: c.nome,
        contato: c.contato,
        telefone: c.telefone,
        email: c.email,
        cidade: c.cidade,
        ramo: c.ramo,
        empresaId: c.empresaId,
        observacao: c.observacao,
        servicos: [...new Set(itensAtivos.map((i) => NOME_SERVICO_URUTAU[i.servico]))],
        mensalidade: ativos.reduce((s, k) => s + mensalidadeNoMes(k, itensCalc.filter((i) => i.contratoId === k.id), mes), 0),
        ativo: ativos.length > 0,
        desde: deles.length ? deles.map((k) => k.inicio).sort()[0] : null,
        emAtraso: atraso.reduce((s, a) => s + a.valor, 0),
        cobrancasAtrasadas: atraso.length,
      };
    })
    .sort((a, b) => Number(b.ativo) - Number(a.ativo) || b.mensalidade - a.mensalidade || a.nome.localeCompare(b.nome, "pt-BR"));
}
export type ClienteDaAgencia = Awaited<ReturnType<typeof clientesAgencia>>[number];

/**
 * Contratos com tudo o que cada um cobra: tipo (mensalidade, manutenção, contratação, projeto),
 * promoção, quem fechou e quem executa (só os nomes; percentuais e valores de comissão ficam na
 * Central), observações e quanto falta receber até o fim do prazo. Ativos primeiro.
 */
export async function contratosAgencia(db: BancoDeDados, mes: Mes) {
  const [lista, itens, clientes, equipe] = await Promise.all([
    db.select().from(contratos).orderBy(asc(contratos.inicio)),
    db.select().from(contratoItens),
    db.select({ id: clientesUrutau.id, nome: clientesUrutau.nome, quemTrouxeId: clientesUrutau.quemTrouxeId, observacao: clientesUrutau.observacao }).from(clientesUrutau),
    db.select({ id: usuarios.id, nome: usuarios.nome }).from(usuarios).where(eq(usuarios.superadmin, true)),
  ]);
  const clienteDe = new Map(clientes.map((c) => [c.id, c]));
  const nomeDe = new Map(equipe.map((p) => [p.id, p.nome]));
  return lista
    .map((c) => {
      const deste = itens.filter((i) => i.contratoId === c.id);
      const cli = clienteDe.get(c.clienteId);
      const calc = { ...c, id: c.id, clienteId: c.clienteId, status: c.status };
      return {
        id: c.id,
        cliente: cli?.nome ?? "",
        clienteId: c.clienteId,
        observacaoCliente: cli?.observacao ?? null,
        fechouCom: cli?.quemTrouxeId ? (nomeDe.get(cli.quemTrouxeId) ?? null) : null,
        status: c.status,
        inicio: c.inicio,
        fim: ultimoMesDoContrato(c),
        meses: c.meses,
        diaVencimento: c.diaVencimento,
        descontoPcm: c.descontoPcm,
        descontoMeses: c.descontoMeses,
        observacao: c.observacao,
        motivoEncerramento: c.motivoEncerramento,
        mensalidade: mensalidadeNoMes(c, deste, mes),
        restante: c.status === "ativo" ? restanteDoContrato(calc, deste, mes) : null,
        itens: deste.map((i) => ({
          id: i.id,
          servico: NOME_SERVICO_URUTAU[i.servico],
          tipo: i.tipo,
          descricao: i.descricao,
          recorrencia: i.recorrencia,
          valor: i.valorCentavos,
          promocao: i.valorPromocionalCentavos,
          mesesPromocao: i.mesesPromocao,
          inicio: i.inicio,
          ate: i.ate,
          executa: i.executorId ? (nomeDe.get(i.executorId) ?? null) : null,
        })),
      };
    })
    .sort((a, b) => (a.status === "ativo" ? 0 : 1) - (b.status === "ativo" ? 0 : 1) || b.inicio.localeCompare(a.inicio));
}

/** Custos que valem no mês (da empresa e de cada cliente) e o custo dos serviços cobrados. */
export async function custosAgencia(db: BancoDeDados, mes: Mes) {
  const [custos, series] = await Promise.all([custosAtivos(db), seriesDaCentral(db, mes, mes)]);
  const doMes = custos.filter((c) => custoValeNoMes(c.custo, mes));
  return {
    lista: doMes.map((c) => ({
      id: c.custo.id,
      descricao: c.custo.descricao,
      categoria: c.custo.categoria,
      recorrencia: c.custo.recorrencia,
      valor: c.custo.valorCentavos,
      inicio: c.custo.inicio,
      fim: c.custo.fim,
      cliente: c.cliente,
    })),
    empresa: doMes.reduce((s, c) => s + c.custo.valorCentavos, 0),
    servicos: series.custoServicos.get(mes) ?? 0,
    comissoes: series.comissoes.get(mes) ?? 0,
  };
}

/**
 * Simples (ou o regime da empresa) calculado pelo faturamento da Central: o que foi cobrado no
 * mês pela competência, como venda de serviço. A folha não está na Central, então o Fator R só
 * vale se a empresa tiver folha lançada no painel (hoje: não).
 */
export async function impostoAgencia(db: BancoDeDados, empresa: Empresa, mes: Mes) {
  const de = somarMeses(mes, -12);
  const [tabelas, s] = await Promise.all([carregarTabelasFiscais(db, empresa.id), seriesDaCentral(db, de, mes)]);
  const series: Series = new Map(ultimosMeses(mes, 13).map((m) => [m, { comercio: 0, servico: s.faturado.get(m) ?? 0, folha: 0 }]));
  return { imposto: calcularImpostoMes(empresaFiscal(empresa), mes, series, tabelas), faturado: s.faturado.get(mes) ?? 0 };
}

/**
 * Receita contratada para os próximos meses (a partir de `de`), separando o garantido por contrato
 * com prazo do que segue enquanto o cliente ficar; e o que está em aberto hoje (a receber e atrasado).
 */
export async function previsaoAgencia(db: BancoDeDados, de: Mes, hoje: Data, meses = 12) {
  const [{ contratosCalc, itensCalc }, abertas] = await Promise.all([
    carregarContratos(db),
    db
      .select({ valor: cobrancas.valorCentavos, vencimento: cobrancas.vencimento })
      .from(cobrancas)
      .where(eq(cobrancas.status, "a_receber")),
  ]);
  const porMes = previsaoDeReceita(contratosCalc, itensCalc, de, meses);
  // O mês de partida já tem cobrança gerada: o que dela já foi pago não é "a receber" de novo.
  return {
    porMes,
    total: porMes.reduce((s, m) => s + m.total, 0),
    garantido: porMes.reduce((s, m) => s + m.garantido, 0),
    semPrazo: porMes.reduce((s, m) => s + m.semPrazo, 0),
    emAberto: abertas.reduce((s, c) => s + c.valor, 0),
    atrasado: abertas.filter((c) => c.vencimento < hoje).reduce((s, c) => s + c.valor, 0),
    restantePorContrato: Object.fromEntries(contratosCalc.filter((c) => c.status === "ativo").map((c) => [c.id, restanteDoContrato(c, itensCalc, de)])) as Record<string, number | null>,
  };
}
