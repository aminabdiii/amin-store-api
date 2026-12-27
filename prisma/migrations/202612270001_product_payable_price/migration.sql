ALTER TABLE "Product"
ADD COLUMN "payablePrice" DECIMAL(20, 2)
GENERATED ALWAYS AS (round("price" * (100 - "discount") * 0.01, 2)) STORED NOT NULL;
