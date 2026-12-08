CREATE TYPE "public"."autor_solicitacao" AS ENUM('cliente', 'equipe', 'sistema');--> statement-breakpoint
CREATE TYPE "public"."prioridade_solicitacao" AS ENUM('baixa', 'normal', 'alta');--> statement-breakpoint
CREATE TYPE "public"."status_solicitacao" AS ENUM('nova', 'em_analise', 'aguardando_cliente', 'planejada', 'em_andamento', 'concluida', 'recusada');--> statement-breakpoint
CREATE TYPE "public"."tipo_solicitacao" AS ENUM('aba', 'funcionalidade', 'melhoria', 'servico', 'atendimento', 'problema');--> statement-breakpoint
CREATE TABLE "anexos_solicitacao" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"solicitacao_id" uuid NOT NULL,
	"mensagem_id" uuid,
	"nome" text NOT NULL,
	"tipo" text NOT NULL,
	"tamanho" integer NOT NULL,
	"url" text NOT NULL,
	"caminho" text NOT NULL,
	"enviado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "anexos_solicitacao_tamanho" CHECK ("anexos_solicitacao"."tamanho" > 0)
);
--> statement-breakpoint
CREATE TABLE "mensagens_solicitacao" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"solicitacao_id" uuid NOT NULL,
	"autor" "autor_solicitacao" NOT NULL,
	"autor_id" uuid,
	"texto" text NOT NULL,
	"interna" boolean DEFAULT false NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "msg_solicitacao_empresa_id_uq" UNIQUE("empresa_id","id"),
	CONSTRAINT "msg_solicitacao_interna" CHECK (not "mensagens_solicitacao"."interna" or "mensagens_solicitacao"."autor" <> 'cliente')
);
--> statement-breakpoint
CREATE TABLE "solicitacoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"numero" integer GENERATED ALWAYS AS IDENTITY (sequence name "solicitacoes_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"empresa_id" uuid NOT NULL,
	"tipo" "tipo_solicitacao" NOT NULL,
	"titulo" text NOT NULL,
	"descricao" text NOT NULL,
	"status" "status_solicitacao" DEFAULT 'nova' NOT NULL,
	"prioridade" "prioridade_solicitacao" DEFAULT 'normal' NOT NULL,
	"responsavel_id" uuid,
	"criado_por" uuid,
	"ultima_atividade_em" timestamp with time zone DEFAULT now() NOT NULL,
	"vista_pelo_cliente_em" timestamp with time zone DEFAULT now() NOT NULL,
	"vista_pela_equipe_em" timestamp with time zone,
	"concluida_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "solicitacoes_numero_uq" UNIQUE("numero"),
	CONSTRAINT "solicitacoes_empresa_id_uq" UNIQUE("empresa_id","id")
);
--> statement-breakpoint
ALTER TABLE "anexos_solicitacao" ADD CONSTRAINT "anexos_solicitacao_enviado_por_usuarios_id_fk" FOREIGN KEY ("enviado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anexos_solicitacao" ADD CONSTRAINT "anexo_solicitacao_fk" FOREIGN KEY ("empresa_id","solicitacao_id") REFERENCES "public"."solicitacoes"("empresa_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anexos_solicitacao" ADD CONSTRAINT "anexo_mensagem_fk" FOREIGN KEY ("empresa_id","mensagem_id") REFERENCES "public"."mensagens_solicitacao"("empresa_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensagens_solicitacao" ADD CONSTRAINT "mensagens_solicitacao_autor_id_usuarios_id_fk" FOREIGN KEY ("autor_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensagens_solicitacao" ADD CONSTRAINT "msg_solicitacao_fk" FOREIGN KEY ("empresa_id","solicitacao_id") REFERENCES "public"."solicitacoes"("empresa_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "solicitacoes" ADD CONSTRAINT "solicitacoes_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "solicitacoes" ADD CONSTRAINT "solicitacoes_responsavel_id_usuarios_id_fk" FOREIGN KEY ("responsavel_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "solicitacoes" ADD CONSTRAINT "solicitacoes_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "anexos_solicitacao_idx" ON "anexos_solicitacao" USING btree ("solicitacao_id");--> statement-breakpoint
CREATE INDEX "msg_solicitacao_idx" ON "mensagens_solicitacao" USING btree ("solicitacao_id","criado_em");--> statement-breakpoint
CREATE INDEX "solicitacoes_empresa_idx" ON "solicitacoes" USING btree ("empresa_id","ultima_atividade_em");--> statement-breakpoint
CREATE INDEX "solicitacoes_status_idx" ON "solicitacoes" USING btree ("status","ultima_atividade_em");