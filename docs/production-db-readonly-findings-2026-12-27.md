# Diagnóstico read-only do banco de produção — 2026-12-27

## Escopo e identificação

Esta verificação complementa e atualiza a investigação inicial registrada em [environment-validation-2026-12-27.md](./environment-validation-2026-12-27.md).

A documentação do ciclo 15 em [rule-evaluation-state-store.md](./rule-evaluation-state-store.md) registra a reconciliação da variável criptografada `DATABASE_URL` do projeto Vercel `monsys` com o projeto Neon `young-fire-17647818`, branch `main` (`br-falling-paper-b7ipzjfn`) e database `neondb`. A consulta atual ao Neon confirma que essa branch está `ready`, é a branch default/protegida e tem restrições de exclusão por ser a branch de produção da Vercel.

Nenhuma URL, senha ou token foi lido ou reproduzido nesta verificação.

## Evidências consultadas

Todas as consultas abaixo foram estritamente read-only e executadas no database `neondb`, branch `br-falling-paper-b7ipzjfn`, projeto `young-fire-17647818`.

- Identidade da sessão SQL: `current_user = neondb_owner`, `session_user = neondb_owner`, `current_database = neondb`, PostgreSQL `18.7`.
- A role `neondb_owner` retorna `rolsuper = false` e **`rolbypassrls = true`**.
- O schema `public` contém 17 tabelas: `account`, `action_results`, `actions`, `agent_credentials`, `agents`, `audit_logs`, `events`, `incidents`, `organization_members`, `organizations`, `rules`, `runbooks`, `session`, `telemetry_samples`, `timeline_entries`, `user` e `verification`.
- **RLS está desabilitada nas 17 tabelas** (`relrowsecurity = false`); não foram encontradas políticas em `pg_policies`.
- **Nenhuma foreign key foi encontrada** em `pg_constraint` para o schema `public`.
- `public.rule_evaluation_states` não existe.
- Na consulta de roles `anon` e `authenticated`, apenas `neondb_owner` estava presente. A listagem de privilégios em `information_schema.role_table_grants` retornou grants somente para `neondb_owner`; não foram observados grants de tabela para `PUBLIC`, `anon` ou `authenticated`.
- A role `neondb_owner` tem SELECT, INSERT, UPDATE e DELETE em todas as 17 tabelas, além de TRUNCATE e outros privilégios de owner.

As consultas de catálogo não identificaram uma tabela de histórico de migrations por nome/coluna contendo `migration`. Isso não prova que inexista outro mecanismo externo de histórico; o status de aplicação das migrations permanece não conciliado.

## Interpretação e riscos

1. O runtime documentado usa uma role com `BYPASSRLS`; portanto, RLS não é uma barreira efetiva para essa conexão.
2. A ausência de RLS nas 17 tabelas diverge das migrations versionadas `20261111234242_operational_foundation.sql` e `20261111234324_lock_down_server_tables.sql`, que habilitam RLS e revogam privilégios públicos/browser.
3. A ausência total de foreign keys diverge do modelo relacional definido pelas migrations, incluindo vínculos de credenciais, agentes, incidentes, ações e timeline.
4. A ausência de `rule_evaluation_states` impede habilitar o caminho PostgreSQL persistente de avaliação de regras no banco consultado.
5. Não foram observados grants de tabela para `PUBLIC`, `anon` ou `authenticated` nesta inspeção. Portanto, **não afirmar exposição pública direta com base apenas na ausência de RLS**. O risco confirmado é a falta das garantias de RLS e integridade referencial esperadas, somada à conexão do backend com uma role que ignora RLS.
6. A aplicação já faz verificações de organização em vários caminhos da API, mas isso não substitui constraints relacionais nem corrige a divergência do schema.

## Decisões de segurança

- Nenhuma escrita SQL foi executada.
- Nenhuma migration foi aplicada.
- Nenhuma role, grant, política, variável de ambiente, branch, compute ou deployment foi alterado.
- Nenhum segredo foi descriptografado, copiado ou exposto.
- Nenhuma tentativa de criar credencial alternativa foi feita.

A branch consultada é a branch de produção da Vercel. As instruções de `AGENTS.md` vedam alterações de banco/produção sem revisão explícita; esta etapa limita-se ao diagnóstico e documentação.

## Próximos passos obrigatórios

1. Tratar a role atual e o schema como bloqueadores de homologação/cutover; não habilitar `RULE_EVALUATION_PERSISTENCE=postgres`.
2. Preparar plano de correção com credencial de runtime de menor privilégio, sem `BYPASSRLS`, sem ownership das tabelas e com grants mínimos revisados. Better Auth continua acessando o banco pelo backend; não criar políticas de navegador baseadas em `auth.uid()`.
3. Preparar migrations aditivas e reconciliáveis para RLS, FKs tenant-aware e `rule_evaluation_states`, com inventário de órfãos/duplicatas e plano de rollback.
4. Executar os ensaios somente em branch isolada não produtiva, usando credencial de runtime realista, e validar `npm run db:check`, autenticação, RBAC, isolamento entre organizações, ingestão concorrente e rollback.
5. Somente após revisão e aprovação específicas, planejar cutover do runtime e validação pós-deploy.

**Status:** identidade do banco de produção reconciliada; divergência crítica entre migrations e schema observado confirmada; nenhuma remediação remota executada.
