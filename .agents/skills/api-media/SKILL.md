---
name: api-media
description: Handle backend avatar and administrator image uploads, WebP conversion and storage failures.
---

Trace multipart limits in src/bootstrap.ts and ownership in src/media/media.controller.ts
through src/media/media.service.ts. Check single-file enforcement, signature,
pixel bounds and immutable WebP output. Use synthetic fixtures and mocked
storage. Exercise cross-user access and a failed database write. Confirm cleanup
only removes the failed upload and leaves previous assets available.

Follow the test database requirements in AGENTS.md. After building, run the
relevant existing cases and add a focused regression for uncovered behavior.

```sh
node --test --test-name-pattern='safe uploads|valid avatar|Blob uploads|multipart limits' dist/test/api.test.js
```
