# Rule evaluation state store contract

**Status:** PostgreSQL adapter and additive migration are versioned, but no hosted migration or production cutover has been performed. The runtime remains in-memory by default. Enable `RULE_EVALUATION_PERSISTENCE=postgres` only after applying and verifying the migration on the target database.

## Why this contract exists

A rule evaluation reads prior state, checks the duration window and alert latch, then writes the next state. A plain read followed by a separate write is not atomic: concurrent requests can both observe an untriggered state and both emit an event.

The RuleEvaluationStateStore transact(scopeKey, operation) contract requires the read, decision and write to behave as one serialized operation for a given scope key. Different scope keys may proceed independently.

## Required semantics

- Serialize operations with the same scopeKey.
- Provide the latest committed state to the operation.
- Persist the returned state before resolving the transaction promise.
- Treat an undefined state as deleting/resetting the scope.
- Preserve timestamps as timestamps, not locale-formatted strings.
- Release locks on both success and failure.
- Do not hold one global lock for all organizations/devices/rules.

The in-memory adapter serializes by key and is suitable for deterministic tests and single-process development only. It is not durable and does not coordinate separate serverless instances.

## PostgreSQL adapter implemented in the repository

The versioned PostgreSQL adapter uses a dedicated table with a primary key on scope_key and a JSONB or typed-column representation of active_since, last_sample_at, and triggered.

Within one database transaction, it must:
1. Acquire a transaction-scoped advisory lock derived from the exact scope key. Hash collisions may cause extra waiting, but the primary key remains the correctness boundary.
2. Read the current row.
3. Execute the state transition.
4. Upsert the returned state or delete the row when the transition resets it.
5. Commit before returning the evaluation result.

A unique primary key on scope_key is mandatory. The adapter must not use process-local mutexes as its cross-instance concurrency mechanism.

## Deployment gate

The adapter already exists in `src/server/rule-evaluation-state-store.ts` and its migration is `database/migrations/20261115190000_rule_evaluation_state.sql`. Do not enable it merely because these files were merged. Verify the target database and application connection role first; the runtime still selects memory unless `RULE_EVALUATION_PERSISTENCE=postgres` is explicitly configured.

As inspected on 2026-11-21, the dedicated MonsYs Neon database has the first 16 tables but lacks `rule_evaluation_states`. Apply only the pending migration in isolated staging, then inject `DATABASE_CHECK_URL` and run `npm run db:check`. Exit 0 confirms the inspected schema/access prerequisites, not a full application or production approval. Test the authenticated ingestion and concurrent evaluation flow before changing the runtime flag.

State persistence is transactional per scope. For the canonical `POST /api/operations` payload with `type: telemetry`, a `rule`, and `RULE_EVALUATION_PERSISTENCE=postgres`, the repository now exposes an atomic path that commits the telemetry sample, rule-state transition, event, incident and timeline together. The telemetry sample ID is the idempotency boundary: retries return the duplicate result without advancing state or creating another incident. The legacy rule/sample payload and the in-memory fallback are not covered by this transaction. This feature remains opt-in and must not be enabled in a hosted environment until the exact runtime database, schema and restricted connection role are validated. See [the current resumption report](./project-resumption-2026-11-21.md).


## Gates separados de prontidão (Ciclo 12)

O comando `npm run db:check` agora reporta `foundationReady` e `rulePersistenceReady`, além do campo histórico `ready` (equivalente ao gate estrito de persistência). O primeiro valida as 16 tabelas-base; o segundo exige também `rule_evaluation_states`, esquema, RLS, ausência de grants ao navegador e acesso da role SQL conectada. A ausência da tabela opcional não deve ser confundida com falha da fundação, mas **nunca** autoriza ativar `RULE_EVALUATION_PERSISTENCE=postgres`. A ferramenta retorna código 0 apenas quando `rulePersistenceReady` é verdadeiro. Para homologação, executar com `DATABASE_CHECK_URL` da role efetiva do runtime no staging isolado; não usar o owner como substituto. O rollback operacional é voltar `RULE_EVALUATION_PERSISTENCE` ao modo em memória, sem excluir a tabela (preservação de dados); validar perda de continuidade entre instâncias antes de qualquer cutover.


## Ciclo 12 — ensaio em branch Neon isolada (02/12/2026)

Projeto Neon `noisy-feather-61781482`; branch **não default** `przero-c12-rule-state-staging` (`br-snowy-band-b6oe9hux`), derivada de `main` (`br-lively-pond-b6f3wt11`). Esta branch é dedicada a ensaio, não autoriza uso produtivo e não substitui o banco main. Antes da migration: 16 tabelas, sem `rule_evaluation_states`. Aplicada exclusivamente nesta branch a migration versionada `20261115190000_rule_evaluation_state.sql` (criação, RLS, REVOKE PUBLIC e revogações de papéis browser quando presentes).

Consulta real após aplicação: 17 tabelas, `public.rule_evaluation_states` presente, RLS habilitada, sem grants públicos; conexão disponível usa `monsys_owner`, que possui permissões CRUD como owner. Um estado **sintético** (`przero_c12_disposable_check_20261202`) foi inserido, lido e excluído; consulta posterior confirmou zero registros sintéticos. Tentativa de gravar `{"triggered":"not_boolean"}` foi rejeitada com SQLSTATE `23514`, validando a constraint da coluna JSONB.

**Limitação obrigatória:** o owner Neon não comprova permissões da role usada no runtime. A branch precisa receber somente o papel de staging com os grants mínimos revisados; o operador deve configurar `DATABASE_CHECK_URL` para esse papel e executar `npm run db:check`, depois simular persistência habilitada/desabilitada na aplicação com dados descartáveis. Não alterar a role/proteção de produção, não habilitar `RULE_EVALUATION_PERSISTENCE` no ambiente produtivo, não copiar segredos para logs. Conservar a branch de staging para conferência do revisor; antes da remoção, validar que não contém trabalho humano.


## Ciclo 14 — conferência da identidade Vercel (02/12/2026)

Conferimos a variável criptografada `DATABASE_URL` do projeto Vercel `monsys` **sem expor a senha ou o hostname**: a URI seleciona role SQL `neondb_owner`, database `neondb`, conexão Neon por pooler. Ela está configurada conjuntamente para `production`, `preview` e `development`, sem escopo de branch. A role `neondb_owner` e o banco `neondb` não correspondem à branch Neon examinada anteriormente: `noisy-feather-61781482` usa `monsys` e `monsys_owner` na main, e sua staging contém também `przero_c13_runtime`. **Não tratar a role sintética, o owner de outro banco, ou o CI descartável como identidade efetiva da aplicação**.

A aplicação usa `src/server/database.ts` com `new Pool({connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis:5000, idleTimeoutMillis:30000, statement_timeout:15000})`. Para verificar a identidade real com segurança, primeiro obter evidência do projeto Neon e branch apontados pelo `DATABASE_URL` implantado, SEM reproduzir a credencial. Executar `SELECT current_user,current_database(),current_setting('transaction_read_only')` no mesmo ambiente com leitura apenas, depois `DATABASE_CHECK_URL` isolado para `npm run db:check`. Antes do teste de persistência, confirmar que não se trata de banco compartilhado/produtivo. Nunca aplicar a migration `rule_evaluation_states` ou a política da role de ensaio no banco da Vercel sem separação staging aprovada.

Até compatibilizar projeto, database, role, RLS e rollback, `RULE_EVALUATION_PERSISTENCE` permanece sem habilitação produtiva. O ensaio anterior com `przero_c13_runtime` comprovou apenas o banco sintético na branch descartável. Desabilitar a flag para o modo em memória é o rollback funcional, preservando qualquer estado persistido.


## Ciclo 15 — principal real e vedação de owner/BYPASSRLS (02/12/2026)

Reconciliação **somente leitura**, sem copiar senha/URL: o `DATABASE_URL` do projeto Vercel `monsys` corresponde ao endpoint Neon do projeto `young-fire-17647818`, branch default `br-falling-paper-b7ipzjfn`, banco `neondb`, login `neondb_owner`. A role retornou `rolbypassrls=true` e `rolsuper=false`; existem 17 tabelas de domínio no schema `public`, mas **não** existe `public.rule_evaluation_states`. O projeto Neon dedicado `noisy-feather-61781482`, banco `monsys`, é outro banco e seu ensaio não demonstra permissões do aplicativo publicado.

O verificador agora registra `runtimeRoleSafe=false` se o `current_user` **ou** `session_user` possuem `SUPERUSER`, `BYPASSRLS` ou são owners de qualquer tabela requerida sem intermediação. Acesso de owner, mesmo com RLS habilitada, **não** satisfaz os gates `foundationReady` e `rulePersistenceReady`. O campo interno `server_access` verifica apenas grants CRUD. A cobertura exige política permissiva aplicável a cada comando, mas não avalia predicados nem políticas restritivas. Os indicadores de prontidão se referem aos pré-requisitos do catálogo e `runtimePolicyAccessVerified` continua falso. Os testes unitários incluem credenciais privilegiadas e os testes PostgreSQL descartáveis verificam explicitamente a rejeição do owner usado para migrations.

Ação de staging, **não produtiva**: obter credencial distinta de runtime sem bypass/owner, aprovar grants e políticas mínimas, executar `npm run db:check` com `DATABASE_CHECK_URL` dessa role na branch descartável; somente depois validar estados persistentes autorizados, negação entre organizações e rollback. O script continua de leitura e não habilita `RULE_EVALUATION_PERSISTENCE` em lugar algum. Não transferir credenciais nem aplicar migration na branch real apontada pela Vercel.
