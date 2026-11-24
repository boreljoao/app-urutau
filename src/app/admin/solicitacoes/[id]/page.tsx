import Link from "next/link";
import { notFound } from "next/navigation";
import { TituloBloco } from "@/components/central/Pecas";
import { FormOrganizar, FormResposta, FormStatus } from "@/components/central/Solicitacoes";
import { obterDb } from "@/db";
import { quando } from "@/lib/central";
import { exigirSuperadmin } from "@/lib/servidor/acesso";
import { listarEquipe } from "@/lib/servidor/central";
import { marcarVistaPelaEquipe, obterParaEquipe } from "@/lib/servidor/solicitacoes";
import { NOME_STATUS_EQUIPE, NOME_TIPO, ORDEM_STATUS, formatarTamanho } from "@/lib/solicitacoes";
import { mudarStatusAcao, organizarAcao, responderAcao } from "../acoes";

export const metadata = { title: "Solicitação" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

/** Ficha do pedido: a conversa toda (com notas internas), anexos, status, responsável e de quem é. */
export default async function Solicitacao({ params }: { params: Promise<{ id: string }> }) {
  await exigirSuperadmin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const db = obterDb();
  const [s, equipe] = await Promise.all([obterParaEquipe(db, id), listarEquipe(db)]);
  if (!s) notFound();
  await marcarVistaPelaEquipe(db, id);
  const sol = s.solicitacao;
  const agora = new Date();
  const anexosDe = (mensagemId: string | null) => s.anexos.filter((a) => a.mensagemId === mensagemId);
  const Anexos = ({ lista }: { lista: typeof s.anexos }) =>
    lista.length ? (
      <ul className="mt-2 flex flex-wrap gap-2">
        {lista.map((a) => (
          <li key={a.id}>
            <a href={`/admin/solicitacoes/anexo/${a.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-superficie-2 px-2.5 py-1 text-[12px] hover:underline">
              📎 {a.nome} <span className="text-meta">{formatarTamanho(a.tamanho)}</span>
            </a>
          </li>
        ))}
      </ul>
    ) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <section aria-labelledby="t-pedido">
        <p className="mb-1 text-[13px] text-suave">
          <Link href="/admin/solicitacoes" className="underline underline-offset-2">
            Solicitações
          </Link>{" "}
          · #{sol.numero} · {NOME_TIPO[sol.tipo]}
        </p>
        <h1 id="t-pedido" className="mb-4 font-titulo text-2xl font-bold tracking-tight">
          {sol.titulo}
        </h1>

        <article className="mb-4 rounded-xl bg-superficie p-5">
          <p className="mb-2 text-[13px] text-suave">
            {s.autorNome ?? "Cliente"} ({s.empresa.nome}) · {quando(sol.criadoEm, agora)}
          </p>
          <p className="whitespace-pre-wrap text-[15px]">{sol.descricao}</p>
          <Anexos lista={anexosDe(null)} />
        </article>

        <ol className="mb-4 space-y-3">
          {s.mensagens.map((m) =>
            m.autor === "sistema" ? (
              <li key={m.id} className="whitespace-pre-wrap px-2 text-[12px] text-meta">
                {m.interna ? "🔒 " : ""}
                {m.texto} · {quando(m.criadoEm, agora)}
              </li>
            ) : (
              <li
                key={m.id}
                className={`rounded-xl p-4 ${m.interna ? "bg-aviso-fundo" : m.autor === "equipe" ? "ml-8 bg-superficie-2" : "mr-8 bg-superficie"}`}
              >
                <p className="mb-1 text-[12px] text-suave">
                  {m.interna ? "🔒 Nota interna · " : ""}
                  {m.autorNome ?? (m.autor === "cliente" ? "Cliente" : "Equipe")} · {quando(m.criadoEm, agora)}
                </p>
                <p className="whitespace-pre-wrap text-[14px]">{m.texto}</p>
                <Anexos lista={anexosDe(m.id)} />
              </li>
            ),
          )}
        </ol>

        <FormResposta acao={responderAcao.bind(null, id)} />
      </section>

      <aside className="space-y-4">
        <section className="rounded-xl bg-superficie p-5">
          <TituloBloco>Status</TituloBloco>
          <p className="mb-3 text-[13px] text-suave">Agora: {NOME_STATUS_EQUIPE[sol.status]}. O cliente vê cada mudança.</p>
          <FormStatus acao={mudarStatusAcao.bind(null, id)} atual={sol.status} opcoes={ORDEM_STATUS.map((x) => ({ id: x, nome: NOME_STATUS_EQUIPE[x] }))} />
        </section>
        <section className="rounded-xl bg-superficie p-5">
          <TituloBloco>Organizar</TituloBloco>
          <FormOrganizar acao={organizarAcao.bind(null, id)} equipe={equipe.map((p) => ({ id: p.id, nome: p.nome }))} responsavelId={sol.responsavelId} prioridade={sol.prioridade} />
        </section>
        <section className="rounded-xl bg-superficie p-5 text-[14px]">
          <TituloBloco>De quem é</TituloBloco>
          <p>
            <Link href={`/admin/empresas/${s.empresa.id}`} className="font-semibold underline underline-offset-2">
              {s.empresa.nome}
            </Link>
            {s.empresa.cidade ? <span className="text-suave"> · {s.empresa.cidade}</span> : null}
          </p>
          {s.clienteCentral ? (
            <p className="mt-1">
              Cliente na Central:{" "}
              <Link href={`/admin/clientes/${s.clienteCentral.id}`} className="underline underline-offset-2">
                {s.clienteCentral.nome}
              </Link>
            </p>
          ) : (
            <p className="mt-1 text-suave">Esta empresa ainda não está ligada a um cliente da Central.</p>
          )}
          <p className="mt-1 text-suave">
            Pedido por {s.autorNome ?? "—"}
            {s.autorEmail ? ` (${s.autorEmail})` : ""}
          </p>
          <p className="mt-3 text-[12px] text-meta">Projeto ligado: entra quando a gestão de projetos existir (próxima fase).</p>
        </section>
      </aside>
    </div>
  );
}
