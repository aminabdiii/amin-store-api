CREATE TABLE "CartMerge" (
    "id" UUID PRIMARY KEY,
    "cartId" INTEGER NOT NULL REFERENCES "Cart"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "adjusted" BOOLEAN NOT NULL
);
CREATE INDEX "CartMerge_cartId_idx" ON "CartMerge"("cartId");
