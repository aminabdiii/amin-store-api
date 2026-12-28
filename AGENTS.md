# Backend working guide

Use Node 24 and the pnpm version pinned in package.json. See README.md for
local PostgreSQL setup and business rules. Start development with `pnpm dev`.

## Preserve structure and fix defects

Keep the feature layout under src. Trace a request from its controller through
the DTO, service and database operation. Keep admin routes in admin controllers,
wiring in modules and shared infrastructure in src/common. Match neighboring
file names and place decorators on their own lines. Reuse existing helpers.

Preserve intended behavior and public contracts. Existing bugs are never an
invariant. Reproduce the failure, correct its cause at the owning boundary and
add a regression test when applicable. When structure causes a defect, explain
the necessary change and get approval for broad moves or architectural changes.
Avoid unrelated restructuring or weakening tests to match faulty output.

## Entry points and contracts

- src/main.ts starts the app. Check src/bootstrap.ts for Fastify, validation,
  rate limits and Swagger. Check src/app.module.ts for feature registration.
- Keep /api/v1 request and response shapes consistent across DTOs, presenters,
  OpenAPI and consumers. Check docs/frontend-api-mapping.md against current
  frontend services and gateway rules when a change crosses repositories.
- Inspect prisma/schema.prisma and existing migrations before schema changes.
  Review generated SQL for data loss. Keep applied migrations intact.
  Database deployment, imports and destructive operations need separate scope.
- Keep secrets, authorization headers and request bodies out of diagnostics.

## Project skills

Select the relevant workflow in .agents/skills by task:

- api-contract for DTOs, HTTP errors, pagination and OpenAPI.
- api-access for session rotation, permissions and administrator safeguards.
- api-catalog for variants, prices, filtering and stock constraints.
- api-orders for cart concurrency, checkout replay and cancellation.
- api-media for multipart validation, ownership and storage cleanup.

## Verification

Run `pnpm typecheck`, `pnpm lint` and `pnpm format:check` for code changes.
Use `pnpm db:validate` for schema edits. Run `pnpm build` before targeted
compiled tests, for example `node --test dist/test/domain.test.js`.
The full `pnpm test` builds and runs Node tests serially. API tests require a
dedicated migrated TEST_DATABASE_URL ending in _test. Never substitute the
application database. Import integration uses a separate fresh database and
explicit opt-in per docs/import.md. Report skipped checks and their impact.
