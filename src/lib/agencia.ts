import type { ServicoUrutau, TipoItemContrato } from "@/db/schema";
import { type Data, type Mes, mesDe, somarMeses } from "./datas";
import { type Centavos, PCM_100, type Pcm } from "./dinheiro";
import { type ContratoParaCalculo, type ItemCobravel, NOME_SERVICO_URUTAU, itemNoMes, mensalidadeNoMes, ultimoMesDoContrato } from "./contratos-urutau";

/**
 * Números da agência, sem banco. A fonte é a Central (contratos, cobranças e custos da Urutau):
 * nada aqui é digitado de novo, só lido e somado.
 */

export interface ContratoDaAgencia extends ContratoParaCalculo {
  id: string;
  clienteId: string;
  status: "ativo" | "encerrado" | "cancelado";
}

export type ItemDaAgencia = ItemCobravel & {
  id: string;
  tipo?: TipoItemContrato;
  contratoId: string;
  servico: ServicoUrutau;
};

const itensDo = (itens: ItemDaAgencia[], contratoId: string) => itens.filter((i) => i.contratoId === contratoId);

/** Receita recorrente, clientes ativos, cancelamentos do mês e contratos acabando nos próximos 3 meses. */
export function recorrenciaDoMes(lista: ContratoDaAgencia[], itens: ItemDaAgencia[], mes: Mes) {
  const ativosNoMes = lista.filter((c) => c.status === "ativo" || (c.encerradoEm && mesDe(c.encerradoEm) >= mes));
  const mrr = ativosNoMes.reduce((s, c) => s + mensalidadeNoMes(c, itensDo(itens, c.id), mes), 0);
  const mrrAnterior = lista.reduce((s, c) => s + mensalidadeNoMes(c, itensDo(itens, c.id), somarMeses(mes, -1)), 0);
  const clientesAtivos = new Set(lista.filter((c) => c.status === "ativo").map((c) => c.clienteId)).size;
  const clientesInicioMes = new Set(
    lista.filter((c) => c.inicio < `${mes}-01` && (!c.encerradoEm || mesDe(c.encerradoEm) >= somarMeses(mes, -1))).map((c) => c.clienteId),
  ).size;
  const saidas = lista.filter((c) => c.status !== "ativo" && c.encerradoEm && mesDe(c.encerradoEm) === mes).length;
  const vencendo = lista
    .filter((c) => c.status === "ativo")
    .map((c) => ({ c, fim: ultimoMesDoContrato(c) }))
    .filter((x) => x.fim && x.fim >= mes && x.fim <= somarMeses(mes, 3))
    .map((x) => ({ contratoId: x.c.id, clienteId: x.c.clienteId, fim: x.fim! }));
  return {
    mrr,
    mrrAnterior,
    clientesAtivos,
    ticketMedio: clientesAtivos ? Math.round(mrr / clientesAtivos) : 0,
    cancelamentos: saidas,
    churnPcm: clientesInicioMes ? Math.round((saidas / clientesInicioMes) * 100_000) : null,
    vencendo,
  };
}

export interface LinhaServico {
  servico: ServicoUrutau;
  nome: string;
  /** Clientes diferentes com esse serviço cobrado no mês (mensal ou avulso). */
  clientes: number;
  /** Quanto o serviço soma por mês nos contratos (só mensais, com desconto). */
  mensal: Centavos;
  /** Projetos avulsos desse serviço cobrados no mês. */
  avulso: Centavos;
}

/** Clientes e receita por serviço no mês, do maior para o menor. Contrato encerrado antes do mês não conta. */
export function clientesPorServico(lista: ContratoDaAgencia[], itens: ItemDaAgencia[], mes: Mes): LinhaServico[] {
  const contratoDe = new Map(lista.filter((c) => c.status !== "cancelado" || c.encerradoEm).map((c) => [c.id, c]));
  const porServico = new Map<ServicoUrutau, { clientes: Set<string>; mensal: number; avulso: number }>();
  for (const i of itens) {
    const c = contratoDe.get(i.contratoId);
    if (!c) continue;
    const v = itemNoMes(c, i, mes);
    if (!v) continue;
    const linha = porServico.get(i.servico) ?? { clientes: new Set<string>(), mensal: 0, avulso: 0 };
    linha.clientes.add(c.clienteId);
    if (i.recorrencia === "mensal") linha.mensal += v.valor;
    else linha.avulso += v.valor;
    porServico.set(i.servico, linha);
  }
  return [...porServico.entries()]
    .map(([servico, l]) => ({ servico, nome: NOME_SERVICO_URUTAU[servico], clientes: l.clientes.size, mensal: l.mensal, avulso: l.avulso }))
    .sort((a, b) => b.mensal + b.avulso - (a.mensal + a.avulso) || b.clientes - a.clientes);
}

/** Margem = o que entrou − custos − comissões da equipe. Em pcm sobre o que entrou (null sem receita). */
export function margem(recebido: Centavos, custos: Centavos, comissoes: Centavos): { valor: Centavos; pcm: Pcm | null } {
  const valor = recebido - custos - comissoes;
  return { valor, pcm: recebido > 0 ? Math.round((valor * PCM_100) / recebido) : null };
}

export type SituacaoCobranca = "paga" | "atrasada" | "a_vencer" | "cancelada";

export function situacaoCobranca(c: { status: "a_receber" | "pago" | "cancelada"; vencimento: Data }, hoje: Data): SituacaoCobranca {
  if (c.status === "pago") return "paga";
  if (c.status === "cancelada") return "cancelada";
  return c.vencimento < hoje ? "atrasada" : "a_vencer";
}

export const NOME_SITUACAO: Record<SituacaoCobranca, string> = { paga: "Paga", atrasada: "Atrasada", a_vencer: "A vencer", cancelada: "Cancelada" };

/** Texto curto para cobrar pelo WhatsApp uma mensalidade atrasada. */
export function textoCobranca(cliente: string, valor: string, vencimento: Data): string {
  const venc = `${vencimento.slice(8)}/${vencimento.slice(5, 7)}`;
  return `Oi, ${cliente}! Tudo bem? A mensalidade de ${valor}, que venceu em ${venc}, ainda não apareceu por aqui. Consegue ver para mim? Se já pagou, me manda o comprovante que eu dou baixa.`;
}

/** Custo da Central num mês: mensal de `inicio` até `fim` (inclusive); único só no mês de `inicio`. Mesma regra da Receita. */
export function custoValeNoMes(c: { recorrencia: "mensal" | "unico"; inicio: Data; fim: Data | null }, mes: Mes): boolean {
  const m = mesDe(c.inicio);
  if (c.recorrencia === "unico") return m === mes;
  return m <= mes && (!c.fim || mesDe(c.fim) >= mes);
}

export const NOME_CATEGORIA_CUSTO: Record<"ferramenta" | "freelancer" | "imposto" | "marketing" | "estrutura" | "outro", string> = {
  ferramenta: "Ferramentas",
  freelancer: "Freelancers",
  imposto: "Impostos",
  marketing: "Marketing",
  estrutura: "Estrutura",
  outro: "Outros",
};

export interface MesPrevisto {
  mes: Mes;
  total: Centavos;
  /** De contratos com prazo (ex.: 12 meses): é o que já está fechado. */
  garantido: Centavos;
  /** De contratos sem prazo: continua enquanto o cliente não cancelar. */
  semPrazo: Centavos;
  porTipo: Record<TipoItemContrato, Centavos>;
}

/**
 * Quanto os contratos ativos vão cobrar em cada um dos próximos `n` meses (a partir de `de`, inclusive),
 * com promoção, desconto e fim de prazo já aplicados. Não inclui o que está atrasado: isso é "a receber".
 */
export function previsaoDeReceita(lista: ContratoDaAgencia[], itens: ItemDaAgencia[], de: Mes, n = 12): MesPrevisto[] {
  const ativos = lista.filter((c) => c.status === "ativo");
  return Array.from({ length: n }, (_, k) => {
    const mes = somarMeses(de, k);
    const m: MesPrevisto = { mes, total: 0, garantido: 0, semPrazo: 0, porTipo: { mensalidade: 0, manutencao: 0, contratacao: 0, projeto: 0 } };
    for (const c of ativos) {
      for (const i of itens) {
        if (i.contratoId !== c.id) continue;
        const v = itemNoMes(c, i, mes);
        if (!v || !v.valor) continue;
        m.total += v.valor;
        if (c.meses) m.garantido += v.valor;
        else m.semPrazo += v.valor;
        m.porTipo[i.tipo ?? (i.recorrencia === "mensal" ? "mensalidade" : "projeto")] += v.valor;
      }
    }
    return m;
  });
}

/** O que ainda falta cobrar de um contrato com prazo, do mês `de` até o fim (null = sem prazo). */
export function restanteDoContrato(c: ContratoDaAgencia, itens: ItemDaAgencia[], de: Mes): Centavos | null {
  const fim = ultimoMesDoContrato(c);
  if (!fim || !c.meses) return null;
  let total = 0;
  for (let mes = de; mes <= fim; mes = somarMeses(mes, 1)) for (const i of itens) if (i.contratoId === c.id) total += itemNoMes(c, i, mes)?.valor ?? 0;
  return total;
}
