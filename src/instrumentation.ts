import type { Instrumentation } from "next";

/**
 * Erros do servidor vão para a tabela erros_app (tela Erros, no painel Urutau), além do log da Vercel.
 * Registrar nunca pode derrubar nada: qualquer falha aqui só vai para o log.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { montarErro } = await import("@/lib/erros");
    const erro = montarErro("app", err, request.method, context);
    if (!erro) return;
    const [{ obterDb }, { registrarErro }] = await Promise.all([import("@/db"), import("@/lib/servidor/erros")]);
    await registrarErro(obterDb(), erro);
  } catch (falha) {
    console.error("Não deu para registrar o erro em erros_app:", falha instanceof Error ? falha.message : falha);
  }
};
