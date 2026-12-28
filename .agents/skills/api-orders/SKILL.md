---
name: api-orders
description: Fix cart quantity races, order replay, stock deductions or cancellation in the backend.
---

Trace src/cart/cart.service.ts and src/orders/orders.service.ts. Distinguish
additive POST from absolute PATCH. For checkout inspect lockCart, the per-user
replay lookup and conditional variant updates inside the transaction. Verify
that a repeated key returns the original order even after the cart empties.

Exercise two buyers competing for one unit and a failure on the second line.
Check order lines, movements, stock and cart together after rollback. For
cancellation restore only actual deductions once. Include historical orders
without deductions when changing status logic.

Follow the test database requirements in AGENTS.md. After building, run the
relevant existing cases and add a focused regression for uncovered behavior.

```sh
node --test --test-name-pattern='atomic and idempotent|cannot oversell|concurrent cart increments' dist/test/api.test.js
```
