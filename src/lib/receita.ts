import type { Recorrencia, ServicoUrutau } from "@/db/schema";
import { type Mes, mesDe, somarMeses } from "./datas";
import { aplicarPcm, type Centavos, dividirArredondado, PCM_100, type Pcm } from "./dinheiro";

/**
 * Regras de dinheiro da Urutau, sem banco: o que cada contrato cobra em cada mês, como um
 * pagamento vira comissão de quem trouxe e de quem executou, e a divisão (teórica) dos sócios.
 *
 * Ordem combinada com os sócios (out/2026):
 *  1. A base é o valor do serviço depois do desconto. Verba de anúncio do cliente não entra.
 *  2. A comissão só nasce quando o cliente paga; mensal enquanto o contrato durar, projeto único uma vez.
 *  3. Quem trouxe o cliente leva `trouxePcm` (10%) direto. Ninguém trouxe = fica no bolo.
 *  4. Quem executa leva `executorPcm` do serviço (site 30%, tráfego 35%, reels/post 35%…),
 *     a não ser que tenha aberto mão (sócio pode).
 *  5. O resto, menos os custos, é dos sócios. Antes, `caixaPcm` (10%) da receita fica de reserva sugerida.
 *     O sócio "maior" leva `diferencaPcm` (5 pontos da receita) a mais que o outro.
 */

export {
  type ContratoParaCalculo,
  type ItemParaCalculo,
  NOME_SERVICO_URUTAU,
  SERVICOS_URUTAU,
  contratoValeNoMes,
  descontoNoMes,
  itemNoMes,
  mensalidadeNoMes,
  mesesEntre,
  ultimoMesDoContrato,
} from "./contratos-urutau";
import { type ContratoParaCalculo, type ItemParaCalculo, itemNoMes, ultimoMesDoContrato } from "./contratos-urutau";

/** As linhas da cobrança de um mês (só os serviços cobrados nele). */
export function linhasDaCobranca(c: ContratoParaCalculo, itens: ItemParaCalculo[], mes: Mes) {
  const linhas: { itemId: string; valor: Centavos; custo: Centavos }[] = [];
  for (const i of itens) {
    const v = itemNoMes(c, i, mes);
    if (v) linhas.push({ itemId: i.id, ...v });
  }
  return { linhas, total: linhas.reduce((s, l) => s + l.valor, 0) };
}

/** Meses que já deveriam ter cobrança: do início do contrato até `ate` (inclusive), respeitando o fim. */
export function mesesACobrar(c: ContratoParaCalculo, ate: Mes): Mes[] {
  const meses: Mes[] = [];
  const fim = ultimoMesDoContrato(c);
  const limite = fim && fim < ate ? fim : ate;
  for (let m = mesDe(c.inicio); m <= limite; m = somarMeses(m, 1)) meses.push(m);
  return meses;
}

export interface GanhoCalculado {
  itemId: string;
  usuarioId: string;
  tipo: "trouxe" | "execucao";
  base: Centavos;
  pcm: Pcm;
  valor: Centavos;
}

/**
 * Transforma um pagamento em comissões. Pagamento parcial reparte proporcionalmente
 * (cada serviço recebe a mesma fração do que foi pago).
 */
export function repartirPagamento(
  linhas: { itemId: string; valor: Centavos }[],
  itens: Pick<ItemParaCalculo, "id" | "executorId" | "executorPcm" | "executorAbriuMao" | "trouxePcm">[],
  quemTrouxeId: string | null,
  pago: Centavos,
  total: Centavos,
): GanhoCalculado[] {
  const ganhos: GanhoCalculado[] = [];
  if (total <= 0 || pago <= 0) return ganhos;
  for (const l of linhas) {
    const item = itens.find((i) => i.id === l.itemId);
    if (!item) continue;
    const base = pago >= total ? l.valor : dividirArredondado(BigInt(l.valor) * BigInt(pago), total);
    if (base <= 0) continue;
    if (quemTrouxeId && item.trouxePcm > 0)
      ganhos.push({ itemId: l.itemId, usuarioId: quemTrouxeId, tipo: "trouxe", base, pcm: item.trouxePcm, valor: aplicarPcm(base, item.trouxePcm) });
    if (item.executorId && !item.executorAbriuMao && item.executorPcm > 0)
      ganhos.push({ itemId: l.itemId, usuarioId: item.executorId, tipo: "execucao", base, pcm: item.executorPcm, valor: aplicarPcm(base, item.executorPcm) });
  }
  return ganhos;
}

export interface Divisao {
  receita: Centavos;
  comissoes: Centavos;
  custos: Centavos;
  /** Receita − comissões − custos. */
  sobra: Centavos;
  caixa: Centavos;
  paraSocios: Centavos;
  socioMaior: Centavos;
  socioMenor: Centavos;
}

/**
 * Divisão teórica do mês: tira comissões e custos, separa a reserva de caixa e reparte o resto.
 * O sócio maior leva `diferencaPcm` da receita a mais: (paraSócios + diferença) ÷ 2.
 * Ex.: receita 1.000, comissões 300, sem custo nem caixa → 700 → 375 e 325.
 */
export function dividirEntreSocios(receita: Centavos, comissoes: Centavos, custos: Centavos, caixaPcm: Pcm, diferencaPcm: Pcm): Divisao {
  const sobra = receita - comissoes - custos;
  const caixa = sobra > 0 ? Math.min(aplicarPcm(receita, caixaPcm), sobra) : 0;
  const paraSocios = sobra - caixa;
  const diferenca = aplicarPcm(receita, diferencaPcm);
  const socioMaior = dividirArredondado(paraSocios + diferenca, 2);
  return { receita, comissoes, custos, sobra, caixa, paraSocios, socioMaior, socioMenor: paraSocios - socioMaior };
}

/** Âncora de preço: quanto custa por dia (mês comercial de 30 dias). */
export const valorPorDia = (mensal: Centavos): Centavos => dividirArredondado(mensal, 30);

/** Multa de rescisão hoje: valor fixo, ou percentual do que falta do contrato (mensalidade × meses restantes). */
export function multaDeRescisao(tipo: "nenhuma" | "valor" | "percentual_restante", valor: number, mensal: Centavos, mesesRestantes: number): Centavos {
  if (tipo === "valor") return valor;
  if (tipo === "percentual_restante") return aplicarPcm(mensal * Math.max(0, mesesRestantes), valor);
  return 0;
}

/** Percentual que o executor recebe se for também quem trouxe: só para mostrar ("40% = 30 + 10"). */
export const percentualTotal = (executorPcm: Pcm, trouxePcm: Pcm, trouxe: boolean) => executorPcm + (trouxe ? trouxePcm : 0);
