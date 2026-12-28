---
name: api-contract
description: Change REST DTOs, normalized error shapes, list pagination or Swagger in this API.
---

Start with the feature controller and DTO. Inspect src/bootstrap.ts and
src/common/http.ts for validation and exception handling. Compare the returned
shape with src/common/presenters.ts and src/common/openapi.ts. Verify a valid
request plus unknown fields, nulls and boundary values. Check decimal strings,
pagination totals and request IDs where applicable. Compare the frontend
gateway method and path with the API before changing a shared contract.

Follow the test database requirements in AGENTS.md. After building, run the
relevant existing cases and add a focused regression for uncovered behavior.

```sh
node --test --test-name-pattern='HTTP contract|bounded identifiers|OpenAPI documents' dist/test/api.test.js
```
