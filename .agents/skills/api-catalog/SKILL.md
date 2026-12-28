---
name: api-catalog
description: Debug backend product options, variant identity, pricing and payable price filtering.
---

Trace src/catalog/catalog.service.ts through src/common/variants.ts and
src/common/money.ts. Check stable option signatures, default variants and
zero initial stock. Before replacing options inspect stock and historical
references from carts, orders and movements.

For discounts use decimal arithmetic and round each unit half-up before
multiplication. Compare inclusive price boundaries against both results and
total count before pagination. Run dist/test/domain.test.js for pure rules.

Follow the test database requirements in AGENTS.md. After building, run the
relevant existing cases and add a focused regression for uncovered behavior.

```sh
node --test --test-name-pattern='catalog normalizes|inclusive payable price' dist/test/api.test.js
```
