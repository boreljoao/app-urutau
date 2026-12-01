# Revisão de segurança do app (Central Urutau) — 01/12/2026

Revisão do código do app-urutau com o pacote Claude-BugHunter. Foram vistos: autenticação, todas as
ações do servidor, rotas de API, webhook do WhatsApp, cron, anexos, chats do site e da demonstração,
e os agentes de IA. Os testes foram feitos só no app local, com banco local e conta de teste. Nenhum
ataque foi feito contra o app no ar. Complementa `painel-urutau/docs/seguranca-2026-11-30.md`.

## Corrigido

| # | Falha | Risco | Correção |
|---|---|---|---|
| 1 | **Login da Central sem limite de tentativas.** Dava para chutar senhas de uma conta da equipe sem parar. Conta da equipe (superadmin) entra em todas as empresas de clientes com poder de dono. O painel já tinha esse freio, mas as contas são as mesmas, então bastava atacar pelo app. | Alto | `(publico)/acoes.ts`: até 10 tentativas por conta e 30 por IP a cada 15 min; senha com mais de 200 caracteres é recusada antes do Argon2 |
| 2 | Leads falsos ilimitados: `/api/site/evento` só conferia o cabeçalho `Origin`, que qualquer programa fora do navegador manda como quiser. Dava para encher o Comercial de leads falsos. | Médio | Até 5 contatos/diagnósticos por hora e 120 eventos a cada 10 min por IP |
| 3 | Sem proteção contra clickjacking: outro site podia carregar a Central num iframe invisível (por cima de "Pôr na equipe", "Pagar", "Excluir") | Médio | `next.config.ts`: `X-Frame-Options: DENY`, `frame-ancestors 'none'`, mais `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `base-uri`/`object-src` |
| 4 | Cadastro sem limite: dava para criar contas em massa | Baixo | Até 5 contas por hora por IP |
| 5 | O login respondia mais rápido para e-mail sem conta, o que revelava quem é cliente | Baixo | Sem conta, confere contra um hash falso; o tempo fica igual ao de uma senha errada |
| 6 | `/saude` aberto a todos mostrava o endereço do banco, os nomes das variáveis de ambiente e o número de contas | Baixo | Para visitantes, só "ok"/"erro"; os detalhes aparecem só para a equipe logada |
| 7 | Troca de senha sem limite: com uma sessão roubada, dava para chutar a senha atual | Baixo | Até 5 tentativas a cada 15 min por conta |
| 8 | O cabeçalho `X-Powered-By: Next.js` anunciava a tecnologia | Informativo | `poweredByHeader: false` |

Os freios ficam em `src/servidor/freio.ts`. Fica fora de `src/lib` para não ser copiado para o painel.

Conferido no app local:
- os cabeçalhos aparecem;
- `/saude` sem login mostra só `{tudo_certo, conexao, tabelas, senhas}`;
- e-mail inexistente: as tentativas pararam com "Muitas tentativas seguidas" depois de 10 no contador;
- o login certo continua entrando;
- `/api/site/evento`: o 6º contato na mesma hora recebeu 429 e as visitas continuaram passando;
- `npx tsc --noEmit` sem erro e os 421 testes passando.

## Conferido e sem falha

- **Autorização por empresa:** as ações do servidor começam com `exigirPermissao`/`exigirAcesso` (ou
  `exigirSuperadmin`/`exigirSocio` na Central). Os ids que vêm do formulário (cliente, fonte,
  categoria, imóvel, conversa, rascunho, aluguel) são conferidos contra a empresa antes de gravar.
  Empresa alheia dá 404.
- **Finanças da Urutau:** todas as ações de receita, custos, comissões e pessoas da equipe exigem
  sócio, não só equipe.
- **Cron:** `CRON_SECRET` comparado com `timingSafeEqual`.
- **Webhook do WhatsApp:** assinatura HMAC conferida com `timingSafeEqual` antes de ler o corpo.
- **Anexos:** só para a equipe, servidos com `nosniff`, CSP `sandbox` e sem cache.
- **Chats do site e da demonstração:** só leem a conversa de quem tem a chave aleatória. Têm limite
  por conversa, por 10 min e por dia.
- **SQL:** parametrizado (Drizzle).
- **Senhas:** Argon2.
- **Sessão:** só o hash do token fica no banco.

## Ainda aberto (decisões, não falhas exploráveis hoje)

- **Conta da equipe sem segundo fator.** Com o freio, chutar senha ficou inviável. Mesmo assim, uma
  senha vazada da equipe abre todos os clientes. Vale exigir um código (app autenticador) para quem é
  superadmin.
- **Venda pelo agente do WhatsApp:** um cliente pode convencer o agente (prompt injection) a registrar
  uma "venda" de qualquer valor até R$ 10 milhões. Ela entra como "a receber" e espera a conferência do
  dono, mas os totais do painel não filtram `conferidoEm`. Até ser conferida, ela já pode aparecer no
  faturamento e no imposto estimado. Dá para contar só vendas conferidas ou pôr um teto por conversa.
- **Chat do site:** o limite diário de mensagens é um só para todos os visitantes, então alguém pode
  gastá-lo e deixar o chat fora do ar até o dia seguinte. O custo continua protegido.
- **Trocar o e-mail da conta** não pede a senha. Hoje não leva a perder a conta, porque não existe
  recuperação por e-mail. Quando ela existir, precisa pedir.
- **O cadastro diz "Já existe uma conta com este e-mail"**, o que revela quem é cliente. O painel faz
  o mesmo.
