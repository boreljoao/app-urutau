import { revalidatePath } from "next/cache";
import { obterDb } from "@/db";
import { quando } from "@/lib/central";
import { exigirSuperadmin } from "@/lib/servidor/acesso";
import { listarErros, marcarErroResolvido } from "@/lib/servidor/erros";

export const metadata = { title: "Erros" };
export const dynamic = "force-dynamic";

const NOME_APP: Record<string, string> = { app: "Central e app", painel: "Painel", "painel-demo": "Demonstração" };

async function resolver(id: string) {
  "use server";
  await exigirSuperadmin();
  await marcarErroResolvido(obterDb(), id);
  revalidatePath("/admin/erros");
}

/** Erros do servidor do app e do painel, agrupados por tela e mensagem. */
export default async function Erros() {
  await exigirSuperadmin();
  const erros = await listarErros(obterDb());
  const abertos = erros.filter((e) => !e.resolvidoEm);
  const agora = new Date();
  return (
    <section aria-labelledby="t-erros">
      <h1 id="t-erros" className="mb-1 font-titulo text-2xl font-bold tracking-tight">Erros</h1>
      <p className="mb-5 text-[15px] text-suave">
        {abertos.length ? `${abertos.length} ${abertos.length === 1 ? "erro aberto" : "erros abertos"}.` : "Nenhum erro aberto."} Cada linha junta as vezes que o mesmo erro
        aconteceu na mesma tela. Só ficam a rota e a mensagem, sem dados de quem estava usando. A demonstração grava no banco dela, não aqui.
      </p>
      {erros.length ? (
        <ul className="divide-y divide-superficie-2 rounded-xl bg-superficie px-5">
          {erros.map((e) => (
            <li key={e.id} className={`grid gap-1 py-4 ${e.resolvidoEm ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-suave">
                <span className="font-semibold text-texto">{NOME_APP[e.app] ?? e.app}</span>
                <span>{e.metodo} {e.rota ?? "rota desconhecida"}</span>
                {e.tipo && <span>{e.tipo}</span>}
                <span>
                  {e.ocorrencias}× · última {quando(e.ultimaEm, agora)} · primeira {quando(e.primeiraEm, agora)}
                </span>
                {e.resolvidoEm ? (
                  <span className="rounded-full bg-superficie-2 px-2 py-0.5 text-[12px]">resolvido</span>
                ) : (
                  <form action={resolver.bind(null, e.id)} className="ml-auto">
                    <button className="text-[13px] font-semibold text-suave hover:text-texto">Marcar como resolvido</button>
                  </form>
                )}
              </div>
              <p className="font-mono text-[13px] break-words">{e.mensagem}</p>
              {e.digest && <p className="text-[12px] text-meta">digest {e.digest}</p>}
              {e.pilha && (
                <details>
                  <summary className="cursor-pointer text-[12px] text-meta">Pilha</summary>
                  <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-[11px] text-suave">{e.pilha}</pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-superficie p-5 text-[15px] text-suave">Nada por aqui. Quando o app ou o painel derem erro no servidor, ele aparece nesta lista.</p>
      )}
    </section>
  );
}
