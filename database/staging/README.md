# Exemplo de concessão RLS somente para staging
Este arquivo foi movido de `database/migrations/` para impedir execução automática em produção. Ele contém o nome **exclusivo** de uma role sintética do staging: `przero_c13_runtime`. Não aplicá-lo por pipelines de deploy nem copiar a role para produção.

Na branch isolada Neon `br-snowy-band-b6oe9hux`, o ensaio com essa role, `rolbypassrls=false`, testou transação de INSERT → SELECT → UPDATE → DELETE em `public.rule_evaluation_states` e confirmou zero resíduos. A política `FOR ALL` é limitada à role identificada, sem `PUBLIC`, `anon` ou `authenticated`.

**Antes de um deploy futuro**: confirmar a role efetiva da aplicação e revisar política, grants e eventual existência de políticas restritivas. O teste positivo da branch sintética não é prova de prontidão de produção. O verificador `db:check` permanece conservador para usuários sob RLS; ele não deve ser contornado nem tratado como green apenas pelos grants. O operador deve rodar o smoke de runtime real no ambiente isolado, coletar a saída sem segredos e manter `RULE_EVALUATION_PERSISTENCE` desabilitado até a aprovação externa.

**Rollback**: restaurar o modo em memória e verificar que novas instâncias não usam a tabela; então revogar grants da role de staging e excluir somente a política de staging, após conferir seus consumidores. Preservar linhas persistidas de qualquer ambiente não descartável.
