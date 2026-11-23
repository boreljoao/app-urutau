CREATE TABLE "erros_app" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app" text NOT NULL,
	"assinatura" text NOT NULL,
	"mensagem" text NOT NULL,
	"digest" text,
	"rota" text,
	"metodo" text,
	"tipo" text,
	"pilha" text,
	"ocorrencias" integer DEFAULT 1 NOT NULL,
	"primeira_em" timestamp with time zone DEFAULT now() NOT NULL,
	"ultima_em" timestamp with time zone DEFAULT now() NOT NULL,
	"resolvido_em" timestamp with time zone,
	CONSTRAINT "erros_app_assinatura" UNIQUE("assinatura")
);
--> statement-breakpoint
CREATE INDEX "erros_app_ultima_idx" ON "erros_app" USING btree ("ultima_em");