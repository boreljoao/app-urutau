import Link from "next/link";
import { eq, sql } from "drizzle-orm";
import { Vazio } from "@/components/central/Pecas";
import { obterDb } from "@/db";
import { type StatusSolicitacao, type TipoSolicitacao, empresas, solicitacoes } from "@/db/schema";
import { quando } from "@/lib/central";
import { exigirSuperadmin } from "@/lib/servidor/acesso";
import { listarEquipe } from "@/lib/servidor/central";
import { listarParaEquipe } from "@/lib/servidor/solicitacoes";
import { NOME_PRIORIDADE, NOME_STATUS_EQUIPE, NOME_TIPO, ORDEM_STATUS, TIPOS_SOLICITACAO } from "@/lib/solicitacoes";

export const metadata = { title: "Solicitações" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;
const COR_STATUS: Record<StatusSolicitacao, string> = {
  nova: "bg-[#fdecea] text-[#b42318]",
  em_analise: "bg-[#e8f0fe] text-[#1d4ed8]",
  aguardando_cliente: "bg-aviso-fundo",
  planejada: "bg-superficie-2",
  em_andamento: "bg-[#e8f0fe] text-[#1d4ed8]",
  concluida: "bg-[#e6f5ec] text-[#18794a]",
  recusada: "bg-superficie-2 text-suave",
};

/** Caixa de entrada: tudo o que os clientes pediram pelo painel, com filtros. */
export default async function Solicitacoes({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; tipo?: string; empresa?: string; responsavel?: string; busca?: string }>;
}) {
  const eu = await exigirSuperadmin();
  const sp = await searchParams;
  const status = sp.status === "todas" || ORDEM_STATUS.includes(sp.status as StatusSolicitacao) ? (sp.status as StatusSolicitacao | "todas") : "abertas";
  const tipo = TIPOS_SOLICITACAO.some((t) => t.id === sp.tipo) ? (sp.tipo as TipoSolicitacao) : undefined;
  const empresaId = sp.empresa && UUID.test(sp.empresa) ? sp.empresa : undefined;
  const responsavelId = sp.responsavel === "ninguem" ? "ninguem" : sp.responsavel === "eu" ? eu.id : sp.responsavel && UUID.test(sp.responsavel) ? sp.responsavel : undefined;
  const db = obterDb();
  const [lista, equipe, comPedidos] = await Promise.all([
    listarParaEquipe(db, { status, tipo, empresaId, responsavelId, busca: sp.busca?.slice(0, 80) }),
    listarEquipe(db),
    db
      .selectDistinct({ id: empresas.id, nome: empresas.nome })
      .from(solicitacoes)
      .innerJoin(empresas, eq(empresas.id, solicitacoes.empresaId))
      .orderBy(sql`${empresas.nome}`),
  ]);
  const agora = new Date();
  return (
    <section aria-labelledby="t-sol">
      <h1 id="t-sol" className="mb-1 font-titulo text-2xl font-bold tracking-tight">
        Solicitações
      </h1>
      <p className="mb-5 text-[15px] text-suave">
        O que os clientes pedem pela aba Solicitações do painel. Pedido de aba ou funcionalidade não muda nada sozinho: a equipe avalia, planeja e faz.
      </p>

      <form className="mb-4 flex flex-wrap items-end gap-2 text-[13px]" role="search">
        <input name="busca" defaultValue={sp.busca ?? ""} placeholder="Buscar título, texto, empresa ou #número" aria-label="Buscar" className="campo !w-64" />
        <select name="status" defaultValue={status} aria-label="Status" className="campo !w-auto">
          <option value="abertas">Abertas</option>
          <option value="todas">Todas</option>
          {ORDEM_STATUS.map((s) => (
            <option key={s} value={s}>
              {NOME_STATUS_EQUIPE[s]}
            </option>
          ))}
        </select>
        <select name="tipo" defaultValue={tipo ?? ""} aria-label="Tipo" className="campo !w-auto">
          <option value="">Todos os tipos</option>
          {TIPOS_SOLICITACAO.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nome}
            </option>
          ))}
        </select>
        <select name="empresa" defaultValue={empresaId ?? ""} aria-label="Empresa" className="campo !w-auto max-w-48">
          <option value="">Todas as empresas</option>
          {comPedidos.map((e) => (
            <option key={e.id} value={e.id}>
              {e.nome}
            </option>
          ))}
        </select>
        <select name="responsavel" defaultValue={sp.responsavel ?? ""} aria-label="Responsável" className="campo !w-auto">
          <option value="">Qualquer responsável</option>
          <option value="eu">Comigo</option>
          <option value="ninguem">Sem responsável</option>
          {equipe.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </select>
        <button className="btn-secundario">Filtrar</button>
        {(sp.busca || sp.status || sp.tipo || sp.empresa || sp.responsavel) && (
          <Link href="/admin/solicitacoes" className="text-suave underline underline-offset-2">
            Limpar
          </Link>
        )}
      </form>

      {lista.length ? (
        <ul className="divide-y divide-superficie-2 rounded-xl bg-superficie px-5">
          {lista.map((s) => (
            <li key={s.id}>
              <Link href={`/admin/solicitacoes/${s.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3.5 hover:opacity-80">
                <span className="w-12 shrink-0 font-titulo text-[13px] text-suave">#{s.numero}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    {(s.nova || s.naoLidas > 0) && <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--destaque)]" aria-label="Novidade" />}
                    <span className="truncate font-semibold">{s.titulo}</span>
                  </span>
                  <span className="block truncate text-[13px] text-suave">
                    {s.empresa} · {NOME_TIPO[s.tipo]}
                    {s.naoLidas > 0 ? ` · ${s.naoLidas} ${s.naoLidas === 1 ? "resposta nova" : "respostas novas"}` : ""}
                  </span>
                </span>
                {s.prioridade !== "normal" && <span className={`text-[12px] ${s.prioridade === "alta" ? "font-semibold text-[#b42318]" : "text-suave"}`}>{NOME_PRIORIDADE[s.prioridade]}</span>}
                <span className="text-[12px] text-suave">{s.responsavel ? s.responsavel.split(" ")[0] : "sem responsável"}</span>
                <span className={`rounded-full px-2 py-0.5 text-[12px] ${COR_STATUS[s.status]}`}>{NOME_STATUS_EQUIPE[s.status]}</span>
                <span className="w-24 text-right text-[12px] text-meta">{quando(s.ultimaAtividadeEm, agora)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Vazio>{status === "abertas" && !sp.busca ? "Nenhuma solicitação aberta. Quando um cliente pedir algo pelo painel, aparece aqui." : "Nada com esses filtros."}</Vazio>
      )}
    </section>
  );
}
