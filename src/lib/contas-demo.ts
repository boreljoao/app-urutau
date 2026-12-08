/**
 * Contas de visitante da demonstração do painel: e-mail num domínio que não existe.
 * Mora aqui (e não só no painel) porque o app também precisa recusar esses e-mails:
 * uma conta de visitante ligada a uma empresa real faria a limpeza das demos apagar a empresa.
 */
export const DOMINIO_DEMO = "demo.painel.invalid";

export const ehDemo = (email: string) => email.trim().toLowerCase().endsWith(`@${DOMINIO_DEMO}`);

/** Mensagem única para quem tenta pôr um visitante numa empresa. */
export const ERRO_EMAIL_DEMO = "Este e-mail é de uma conta de demonstração e não pode entrar numa empresa.";

/**
 * Uma empresa só é apagada pela limpeza das demos se todos os membros forem visitantes.
 * Lista vazia não conta como demo: sem membros não dá para saber de quem é.
 */
export const empresaSoDeVisitantes = (emails: string[]) => emails.length > 0 && emails.every(ehDemo);
