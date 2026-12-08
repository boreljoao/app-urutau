import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { BancoDeDados } from "@/db";
import { clientes, empresas, negociosImoveis } from "@/db/schema";
import { hoje } from "@/lib/datas";
import { ETAPAS_ABERTAS } from "@/lib/imobiliaria";
import { registrarAuditoria } from "./auditoria";

/**
 * Entrada automática no funil: quem chega por um canal (site, WhatsApp) vira um negócio na
 * primeira etapa, para a equipe não perder nenhum contato. Um cliente tem no máximo um negócio
 * aberto: se ele volta, o negócio que já existe continua valendo.
 */

export type OrigemDeEntrada = "Site" | "Diagnóstico do site" | "WhatsApp";

const PROXIMO_PASSO = "Responder o primeiro contato";

/**
 * Abre um negócio na etapa inicial para o cliente, se ele não tiver um aberto.
 * Travado por cliente: duas mensagens ao mesmo tempo abrem um negócio só.
 */
export async function abrirNegocioDeEntrada(
  db: BancoDeDados,
  e: { empresaId: string; clienteId: string; origem: OrigemDeEntrada; procura: string; agora?: Date },
): Promise<{ id: string; novo: boolean }> {
  const r = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`negocio-entrada:${e.empresaId}:${e.clienteId}`}))`);
    const [aberto] = await tx
      .select({ id: negociosImoveis.id })
      .from(negociosImoveis)
      .where(
        and(
          eq(negociosImoveis.empresaId, e.empresaId),
          eq(negociosImoveis.clienteId, e.clienteId),
          isNull(negociosImoveis.excluidoEm),
          inArray(negociosImoveis.etapa, [...ETAPAS_ABERTAS]),
        ),
      )
      .limit(1);
    if (aberto) return { id: aberto.id, novo: false };
    const [n] = await tx
      .insert(negociosImoveis)
      .values({
        empresaId: e.empresaId,
        clienteId: e.clienteId,
        tipo: "compra",
        etapa: "lead",
        origem: e.origem,
        procura: e.procura.trim().slice(0, 500),
        proximoPasso: PROXIMO_PASSO,
        proximoEm: hoje(e.agora),
      })
      .returning({ id: negociosImoveis.id });
    return { id: n.id, novo: true };
  });
  if (r.novo)
    await registrarAuditoria(db, { empresaId: e.empresaId, ator: "sistema", acao: "negocio.criar", entidade: "negocio", entidadeId: r.id, dados: { origem: e.origem } });
  return r;
}

/**
 * O atendente do WhatsApp entendeu o que o cliente quer: o negócio aberto por ele ganha esse
 * resumo como "o que procura", enquanto ainda está no começo do funil e ninguém escreveu nada à mão.
 */
export async function anotarProcuraDoWhatsapp(db: BancoDeDados, empresaId: string, clienteId: string, resumo: string) {
  const texto = resumo.trim().slice(0, 500);
  if (!texto) return;
  await db
    .update(negociosImoveis)
    .set({ procura: texto, atualizadoEm: new Date() })
    .where(
      and(
        eq(negociosImoveis.empresaId, empresaId),
        eq(negociosImoveis.clienteId, clienteId),
        eq(negociosImoveis.origem, "WhatsApp"),
        isNull(negociosImoveis.excluidoEm),
        inArray(negociosImoveis.etapa, ["lead", "atendimento"]),
        isNull(negociosImoveis.criadoPor),
      ),
    );
}

export interface ContatoDoSite {
  tipo: "contato" | "diagnostico";
  nome: string | null;
  negocio: string | null;
  telefone: string | null;
  email: string | null;
  mensagem: string | null;
  dores: string[];
  tamanho: string | null;
  pagina: string | null;
}

/**
 * Contato ou diagnóstico do site vitrine vira cliente e negócio no funil da empresa dona do site
 * (SITE_EMPRESA_ID). Acha o cliente pelo telefone ou pelo e-mail; sem nenhum dos dois, não entra.
 */
export async function contatoDoSiteNoFunil(db: BancoDeDados, empresaId: string | undefined, d: ContatoDoSite, agora = new Date()) {
  if (!empresaId || !/^[0-9a-f-]{36}$/i.test(empresaId)) return null;
  if (!d.telefone && !d.email) return null;
  const [empresa] = await db.select({ id: empresas.id }).from(empresas).where(eq(empresas.id, empresaId));
  if (!empresa) return null;

  const nome = (d.negocio && d.nome ? `${d.nome} (${d.negocio})` : d.nome || d.negocio || d.telefone || d.email || "Contato do site").slice(0, 120);
  const pelo = d.telefone ? eq(clientes.telefone, d.telefone) : eq(sql`lower(${clientes.email})`, d.email!);
  const filtro = and(eq(clientes.empresaId, empresaId), isNull(clientes.excluidoEm), pelo);
  let [cliente] = await db.select({ id: clientes.id }).from(clientes).where(filtro).limit(1);
  if (!cliente) {
    [cliente] = await db
      .insert(clientes)
      .values({ empresaId, nome, telefone: d.telefone, email: d.email, origem: "site" })
      .onConflictDoNothing()
      .returning({ id: clientes.id });
    // Dois envios ao mesmo tempo: o outro criou primeiro.
    if (!cliente) [cliente] = await db.select({ id: clientes.id }).from(clientes).where(filtro).limit(1);
    if (!cliente) return null;
  }

  const procura = [
    d.mensagem,
    d.dores.length ? `Marcou no diagnóstico: ${d.dores.join(" · ")}` : null,
    d.tamanho ? `Equipe: ${d.tamanho}` : null,
    d.pagina ? `Página: ${d.pagina}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  return abrirNegocioDeEntrada(db, {
    empresaId,
    clienteId: cliente.id,
    origem: d.tipo === "diagnostico" ? "Diagnóstico do site" : "Site",
    procura: procura || "Pediu contato pelo site",
    agora,
  });
}
