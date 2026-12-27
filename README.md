# MonOpSys

Plataforma SaaS multiempresa para operações de TI, com foco inicial em NOC/MSP e suporte também a departamentos de TI internos.

O MonOpSys conecta monitoramento, eventos, incidentes, atendimento e procedimentos em fluxos operacionais rastreáveis. O objetivo não é apenas exibir alertas: é dar ao operador contexto, responsabilidade, histórico e próximos passos seguros.

> **Estado:** projeto em desenvolvimento. As capacidades descritas abaixo como existentes são limitadas ao que está implementado no repositório; não representam, por si só, homologação hospedada ou prontidão de produção.

## Direção do produto

- [Visão de produto e arquitetura](docs/product-architecture.md)
- [Roadmap incremental](docs/roadmap.md)
- [Revisão técnica e backlog priorizado](docs/engineering-review-2026-11-11.md)
- [Contrato do schema de banco](docs/database-schema-contract.md)
- [Arquitetura de autenticação e segurança](docs/security-auth-architecture.md)
- [Migração e validação do Neon](docs/neon-migration.md)
- [Runtime standalone e Docker Compose](docs/standalone-runtime.md)

## O que existe hoje

- Frontend React, TypeScript e Vite.
- APIs Node.js/TypeScript, com runtime Vercel e opção standalone.
- Autenticação e sessões com Better Auth.
- Organizações, membros e papéis iniciais ADMIN, OPERATOR e VIEWER.
- Autorização de operações delimitada por organização no servidor.
- Provisionamento de credenciais de agentes e endpoint de heartbeat.
- Persistência básica de telemetria (CPU, memória e disco).
- Avaliação de regras, eventos, incidentes e timeline.
- Migrations PostgreSQL, testes automatizados, CI e laboratório local em Docker Compose.

## O que ainda não está completo

O repositório não deve ser apresentado como uma plataforma NOC/MSP pronta. Ainda faltam, entre outros itens, agente Windows distribuível, console NOC completo, modelo de clientes/contratos/serviços MSP, filas e equipes, SLA e escalonamento, Service Desk, Workforce Management, integrações externas de produção, ingestão robusta de eventos, tempo real e analytics. O roadmap detalha a sequência proposta.

## Stack e decisões

| Área | Tecnologia/direção |
|---|---|
| Frontend | React + TypeScript + Vite |
| Backend | Node.js + TypeScript |
| API | REST |
| Banco | PostgreSQL |
| Provedor preferencial | Neon, sujeito à validação por ambiente |
| Autenticação | Better Auth |
| Testes | Vitest + PostgreSQL descartável + smoke tests |
| Deploy atual | Vercel |
| Arquitetura | Monólito modular |

A stack existente será evoluída incrementalmente. Não haverá reescrita para NestJS, Express, outro ORM, microsserviços ou outra hospedagem sem justificativa técnica demonstrável.

## Desenvolvimento local

Requer Node.js 24 e PostgreSQL 17.

1. Instale dependências: `npm ci`.
2. Copie `.env.example` para `.env.local`.
3. Configure as variáveis localmente, incluindo DATABASE_URL e um BETTER_AUTH_SECRET aleatório com pelo menos 32 caracteres.
4. Em um banco novo e descartável, aplique as migrations de `database/migrations/` em ordem. Para bancos existentes, compare o schema e o histórico antes de executar qualquer SQL.
5. Inicie com `npm run dev`.

Comandos de validação:

```sh
npm run typecheck
npm test
npm run build
npm audit
```

Para testes integrados com banco local descartável:

```sh
TEST_DATABASE_URL=postgresql://postgres:senha@localhost:5432/monsys_test npm test
```

O teste integrado não deve utilizar implicitamente o banco configurado para a aplicação. Consulte os documentos de banco antes de configurar ambientes remotos.

## Segurança operacional

- Nunca comitar segredos ou colocar credenciais em mensagens.
- Não executar migrations exploratórias em produção.
- Não tratar presença de tabelas/RLS como prova de isolamento efetivo.
- Não confundir runbook, recomendação, ação solicitada e ação efetivamente executada.
- Ações remotas futuras devem usar catálogo permitido, autorização, aprovações aplicáveis e auditoria.
- Alterações em autenticação, autorização, RLS, schema, dados ou produção exigem revisão reforçada.

## Contribuição e fluxo de trabalho

Desenvolvimento em branches e pull requests. Preservar a branch principal, não fazer force push, não contornar CI e não afirmar validações que não foram executadas. Consulte AGENTS.md para as regras completas de trabalho.

## Licença

Ainda não definida.
