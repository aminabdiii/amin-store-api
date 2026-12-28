---
name: api-access
description: Change backend authentication, refresh rotation, logout, role checks or administrator protection.
---

Follow src/auth/auth.controller.ts into auth.service.ts and auth.guard.ts.
Separate credential issuance from authorization on the next request. Test the
old and successor sessions after rotation, reuse and concurrent logout. Use
synthetic users and assert status and identity without printing credentials.

For privilege changes inspect src/users/users.service.ts and the admin controller.
Check public registration, denied access and the last active administrator.

Follow the test database requirements in AGENTS.md. After building, run the
relevant existing cases and add a focused regression for uncovered behavior.

```sh
node --test --test-name-pattern='refresh reuse|logout includes|last active administrator|privilege injection' dist/test/api.test.js
```
