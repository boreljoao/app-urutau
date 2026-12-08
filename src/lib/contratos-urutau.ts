import type { Recorrencia, ServicoUrutau, TipoItemContrato } from "@/db/schema";
import { type Mes, mesDe, somarMeses } from "./datas";
import { aplicarPcm, type Centavos, PCM_100, type Pcm } from "./dinheiro";

/**
 * O que cada contrato da Urutau cobra em cada mês, sem banco e sem comissões.
 * Fica separado de receita.ts (que tem as regras de comissão e da divisão dos sócios e não sai
 * do app) porque o painel também usa: a Visão geral da agência mostra a receita recorrente.
 */

export const SERVICOS_URUTAU: { id: ServicoUrutau; nome: string }[] = [
  { id: "reels", nome: "Reels" },
  { id: "post", nome: "Post" },
  { id: "criativo", nome: "Criativo" },
  { id: "trafego", nome: "Tráfego pago" },
  { id: "gestao", nome: "Gestão" },
  { id: "automacao", nome: "Automação" },
  { id: "atendente", nome: "Atendente no WhatsApp" },
  { id: "site", nome: "Site" },
  { id: "sistema", nome: "Sistema" },
  { id: "outro", nome: "Outro" },
];
export const NOME_SERVICO_URUTAU = Object.fromEntries(SERVICOS_URUTAU.map((s) => [s.id, s.nome])) as Record<ServicoUrutau, string>;

export interface ContratoParaCalculo {
  /** "AAAA-MM-01" */
  inicio: string;
  meses: number | null;
  descontoPcm: Pcm;
  descontoMeses: number | null;
  /** Último mês cobrado de um contrato encerrado/cancelado ("AAAA-MM-01"). */
  encerradoEm: string | null;
}

export interface ItemParaCalculo {
  id: string;
  recorrencia: Recorrencia;
  valorCentavos: Centavos;
  custoCentavos: Centavos;
  inicio: string | null;
  ate: string | null;
  executorId: string | null;
  executorPcm: Pcm;
  executorAbriuMao: boolean;
  trouxePcm: Pcm;
  /** Mensalidade, manutenção, contratação (luva) ou projeto. Só muda como o valor é chamado; a cobrança segue a recorrência. */
  tipo?: TipoItemContrato;
  /** Preço de promoção nos primeiros `mesesPromocao` meses do serviço (só mensal). */
  valorPromocionalCentavos?: Centavos | null;
  mesesPromocao?: number | null;
}

/** O que basta de um serviço para saber quanto ele cobra num mês. */
export type ItemCobravel = Pick<ItemParaCalculo, "recorrencia" | "valorCentavos" | "custoCentavos" | "inicio" | "ate" | "valorPromocionalCentavos" | "mesesPromocao">;

/** Quantos meses entre dois meses ("AAAA-MM"), b − a. */
export function mesesEntre(a: Mes, b: Mes): number {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

/** Último mês do contrato: o fim do prazo ou o encerramento, o que vier antes; null = sem fim. */
export function ultimoMesDoContrato(c: ContratoParaCalculo): Mes | null {
  const prazo = c.meses ? somarMeses(mesDe(c.inicio), c.meses - 1) : null;
  const encerrado = c.encerradoEm ? mesDe(c.encerradoEm) : null;
  if (prazo && encerrado) return prazo < encerrado ? prazo : encerrado;
  return prazo ?? encerrado;
}

export function contratoValeNoMes(c: ContratoParaCalculo, mes: Mes): boolean {
  if (mes < mesDe(c.inicio)) return false;
  const fim = ultimoMesDoContrato(c);
  return !fim || mes <= fim;
}

/** O desconto vale nos primeiros `descontoMeses` meses (contados do início do contrato); null = sempre. */
export function descontoNoMes(c: ContratoParaCalculo, mes: Mes): Pcm {
  if (!c.descontoPcm) return 0;
  if (c.descontoMeses == null) return c.descontoPcm;
  return mesesEntre(mesDe(c.inicio), mes) < c.descontoMeses ? c.descontoPcm : 0;
}

/** Valor e custo de um serviço em um mês, já com o desconto; null se o serviço não é cobrado nesse mês. */
export function itemNoMes(c: ContratoParaCalculo, i: ItemCobravel, mes: Mes): { valor: Centavos; custo: Centavos } | null {
  if (!contratoValeNoMes(c, mes)) return null;
  const primeiro = mesDe(i.inicio ?? c.inicio);
  if (i.recorrencia === "unico") {
    if (mes !== primeiro) return null;
  } else {
    if (mes < primeiro) return null;
    if (i.ate && mes > mesDe(i.ate)) return null;
  }
  const desconto = descontoNoMes(c, mes);
  // Promoção: nos primeiros N meses do serviço vale o preço promocional (o desconto do contrato, se houver, vale por cima).
  const emPromocao = i.recorrencia === "mensal" && i.valorPromocionalCentavos != null && !!i.mesesPromocao && mesesEntre(primeiro, mes) < i.mesesPromocao;
  const base = emPromocao ? (i.valorPromocionalCentavos as Centavos) : i.valorCentavos;
  return { valor: aplicarPcm(base, PCM_100 - desconto), custo: i.custoCentavos };
}

/** Valor mensal recorrente de um contrato num mês (só serviços mensais, com desconto). */
export function mensalidadeNoMes(c: ContratoParaCalculo, itens: ItemCobravel[], mes: Mes): Centavos {
  return itens.filter((i) => i.recorrencia === "mensal").reduce((s, i) => s + (itemNoMes(c, i, mes)?.valor ?? 0), 0);
}

export const NOME_TIPO_ITEM: Record<TipoItemContrato, string> = {
  mensalidade: "Mensalidade",
  manutencao: "Manutenção",
  contratacao: "Contratação (luva)",
  projeto: "Projeto avulso",
};
/** Recorrência que cada tipo implica: mensalidade e manutenção por mês; contratação e projeto, uma vez. */
export const RECORRENCIA_DO_TIPO: Record<TipoItemContrato, Recorrencia> = { mensalidade: "mensal", manutencao: "mensal", contratacao: "unico", projeto: "unico" };
