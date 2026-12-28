# Frontend integration contract

All routes below use `/api/v1` and authenticated routes require `Authorization: Bearer <accessToken>`.

| Existing service / behavior               | REST replacement                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `signInOrLoginApi.signInUser`             | `POST /auth/register` with `email`, `username`, `fullName`, `password`; returns `user`, `accessToken`, `refreshToken`, `expiresIn`                            |
| `loginUserApi`, refresh, logout           | `POST /auth/login`, `POST /auth/refresh` with `refreshToken`, `POST /auth/logout`                                                                             |
| Current user, role, profile               | `GET /users/me`, `PATCH /users/me` with `fullName`; `DELETE /users/me/avatar` clears the avatar and returns the profile. The immutable asset is retained      |
| Change password                           | `POST /auth/password` with `currentPassword` and new `password`; sign in again afterward                                                                      |
| Upload avatar                             | `POST /media/avatar`, multipart `file`; updates the current user's avatar automatically                                                                       |
| List/manage users                         | `GET /admin/users`, `PATCH /admin/users/:id` with `active` and/or `role`; administrator-only                                                                  |
| Home newest/limited products              | `GET /products?sort=newest&limit=12`                                                                                                                          |
| Discounted products                       | `GET /products?discounted=true&limit=12`                                                                                                                      |
| Product/category list                     | `GET /products?category=<slug>&search=...&sort=...&available=true&preSale=true&discounted=true&minPrice=10.00&maxPrice=50.00&page=1&limit=9`                  |
| Product detail/related/views              | `GET /products/:id`, `GET /products/:id/related`, `POST /products/:id/views`                                                                                  |
| Product creation/update                   | `POST /admin/products`, `PATCH /admin/products/:id`; category and media references use IDs                                                                    |
| Product images                            | `POST /media/images` then use returned IDs as `imageIds`                                                                                                      |
| Stock adjustment/audit                    | `POST /admin/variants/:id/inventory` with signed `delta` and `reason`; `GET` same route for history                                                           |
| Categories                                | `GET /categories`; administrator `POST /admin/categories`, `PATCH`/`DELETE /admin/categories/:id`                                                             |
| Read/change cart                          | `GET /cart`, `POST /cart/items` with `variantId`, `quantity`, `PATCH /cart/items/:variantId` with `quantity`, `DELETE /cart/items/:variantId`, `DELETE /cart` |
| Complete purchase                         | `POST /orders` with `{}` and `Idempotency-Key`; the server calculates totals and empties cart atomically                                                      |
| Own purchase history                      | `GET /orders`, `GET /orders/:id`                                                                                                                              |
| All purchases/delivery                    | `GET /admin/orders`, `GET /admin/orders/:id`, `PATCH /admin/orders/:id/status` with a valid next `status`                                                     |
| Product comments                          | `GET /products/:id/reviews`, `POST /reviews` with `productId`, `content`, `rating`                                                                            |
| Comment moderation                        | `GET /admin/reviews`, `PATCH /admin/reviews/:id` with `approved`, `DELETE /admin/reviews/:id`                                                                 |
| Articles                                  | `GET /articles`, `GET /articles/:id`, administrator `POST /admin/articles`, `PATCH`/`DELETE /admin/articles/:id`                                              |
| Questions, popular brands, store features | `GET /faqs`, `/brands`, `/features`; corresponding administrator `POST /admin/...`, `PATCH`/`DELETE /admin/.../:id`                                           |

Product sorting values: `default`, `newest`, `cheapest`, `most-expensive`, `rate`, `most-view`, `fastest-shipping`. Boolean filters accept the strings `true` and `false`.

Product responses expose `price`, `discount`, `rating`, `views`, `shippingLeadDays`, `isPreSale`, `saleEnabled`, computed `isAvailable`, `category`, `images`, `options` and `variants`. Each variant has an `id`, `stock` and canonical option map, such as `{ "color": "red", "size": "S" }`. Select a variant in the client and submit its ID, instead of copying product objects into the cart.

Guest carts use public `POST /cart/preview` with `{ items: [{ variantId, quantity }] }` for current catalog data. Authenticated `POST /cart/merge` also requires a stable UUID v4 `mergeId`. Retry with the same ID until `merged` is true. Merge adds to existing quantities up to stock and cart limits without reducing existing quantities. Check `adjusted` for omitted or limited items. Resolve a migrated cart before retrying a deferred merge.

Cart responses expose `cartItems`, authoritative `total`, `currency` and `requiresResolution`. Clear and rebuild a migrated cart marked `requiresResolution`; it contains ambiguous legacy selections and cannot be checked out. Quantities must be positive integers, never `count`. Monetary strings must not be converted to binary floating-point for authoritative calculations.

Order responses contain `items` with immutable `unitPrice`, `netUnitPrice`, `quantity`, `discount`, selected `options`, title and image snapshot. Legacy records can have `productId`/`variantId` null because their original products no longer exist.

The API returns profile fields directly (`fullName`, `username`, `avatar`) instead of Supabase `user_metadata`. It never returns a password hash, refresh-token hash, migration archive, legacy owner ID or administrator credential. Role changes and account disabling invalidate sessions.

## Category titles

The required `title` is the primary (English) name. `titleFa` is an optional Persian name with 1–200 characters and at least one non-whitespace character. `POST /admin/categories` and `PATCH /admin/categories/:id` accept both fields. Omit `titleFa` on update to keep the current translation or send `null` to remove it. The separate data migration fills missing translations for 16 known categories only when the exact, case-sensitive slug and primary title both match. It leaves edited names and existing translations untouched. Categories created after migration can omit the translation. Persian clients use `title` when `titleFa` is null.

Category responses, including the `category` embedded in products, return both fields. `GET /categories` and `GET /admin/categories` match `search` against either name or an exact numeric ID before counting and paging. Title sorts use the primary name. Both languages share the same `slug` and product category filter.

## Administration lists and reports

All endpoints below require an active administrator session. Lists return the existing page envelope. Filtering precedes both counting and pagination. All sorts include a deterministic identifier tie-break. Send sensitive terms in JSON with `POST /admin/users/search`, `POST /admin/orders/search` or `POST /admin/reviews/search` instead of placing them in URLs. These accept the same fields as the corresponding GET and return HTTP 200. Flags use the strings `"true"` and `"false"`.

Except for products, list queries take `page`, `limit`, `search`, optional inclusive UTC dates `from` and `to` in YYYY-MM-DD format and `sort` (`newest`, `oldest` or a value below). Text search is a case-insensitive substring. Identifiers must be exact.

| GET route                                                            | Search fields                              | Other filters                                                                                                           | Additional sort values      |
| -------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `/admin/users`                                                       | Full name, username, email, UUID           | `role`, `active`, `excludeSelf`                                                                                         | `name-asc`, `name-desc`     |
| `/admin/orders`                                                      | Order number or customer UUID              | `status`, `paymentStatus` (`NOT_COLLECTED` or `LEGACY_UNKNOWN`), `minTotal`, `maxTotal` (inclusive USD decimal strings) | `total-asc`, `total-desc`   |
| `/admin/reviews`                                                     | Content, author name, username, product ID | `approved`, `rating`, `productId`                                                                                       | `rating-asc`, `rating-desc` |
| `/admin/articles`, `/admin/brands`, `/admin/faqs`, `/admin/features` | Title, ID                                  | —                                                                                                                       | `title-asc`, `title-desc`   |
| `/admin/categories`                                                  | Title, Persian title, ID                   | —                                                                                                                       | `title-asc`, `title-desc`   |
| `/admin/inventory`                                                   | Reason, product title or ID                | `type` (`SALE`, `CANCELLATION`, `ADJUSTMENT`), `variantId`                                                              | `delta-asc`, `delta-desc`   |

`GET /admin/products` keeps catalog queries and adds exact numeric ID matching to title search, plus `saleEnabled`, `inStock` and `archived` flags. The inventory flag checks physical stock regardless of sales or archival status. Use `inStock=false&archived=false` for the overview’s out-of-stock count. The default includes archived products. Availability requires a non-archived, sales-enabled product with positive stock in at least one variant. Price filters use payable prices and price sorts use base prices. `GET /admin/products/:id` can read an archived product. `DELETE /admin/products/:id` archives it. `POST /admin/products/:id/restore` restores it with sales disabled.

`PATCH /admin/users/:id` accepts `active` and/or `role` (`CUSTOMER` or `ADMIN`). Disabling or changing the role invalidates sessions. Enabling an account requires a fresh login. Administrators cannot manage their own access (`SELF_MANAGEMENT`) or remove the last active administrator (`LAST_ADMIN`).

`GET /admin/overview` reports current active customer count, unarchived product count, the subset with no stock, and pending review count. Optional inclusive UTC dates `from` and `to` apply only to orders by creation date. The result includes every status count, the sum of non-cancelled order totals (`orderValue`, exact USD decimal, not collected payments), and up to five products ranked by units on those orders. The ranking groups by product ID, uses the current title, and omits unlinked historical items. Order detail always retains its original line snapshots.
