import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import sanitize from 'sanitize-html';
import { Database } from '../common/database.service';
import {
  contains,
  dateRange,
  dateSort,
  titleSearch,
  titleSort,
  TitleQuery,
} from '../common/admin-list';
import { fail, PageQuery, pageResult, skip } from '../common/http';
import { mediaUrl, presentProduct, productInclude } from '../common/presenters';
import { combinations, OptionInput, signature, stockedVariant } from '../common/variants';
import {
  CategoryDto,
  CreateProductDto,
  InventoryDto,
  AdminProductQuery,
  InventoryQuery,
  UpdateCategoryDto,
  UpdateProductDto,
} from './catalog.dto';
@Injectable()
export class CatalogService {
  constructor(private readonly db: Database) {}
  async list(q: AdminProductQuery, admin = false) {
    const minPrice = q.minPrice === undefined ? undefined : new Prisma.Decimal(q.minPrice);
    const maxPrice = q.maxPrice === undefined ? undefined : new Prisma.Decimal(q.maxPrice);
    if (minPrice && maxPrice && minPrice.gt(maxPrice))
      fail(400, 'INVALID_PRICE_RANGE', 'Minimum price cannot exceed maximum price');

    const where: Prisma.ProductWhereInput = {
      ...(admin ? {} : { archivedAt: null }),
      ...(q.category ? { category: { slug: q.category } } : {}),
      ...(admin
        ? titleSearch(q.search)
        : q.search
          ? { title: { contains: q.search, mode: 'insensitive' } }
          : {}),
      ...(q.preSale ? { isPreSale: q.preSale === 'true' } : {}),
      ...(q.discounted ? { discount: q.discounted === 'true' ? { gt: 0 } : 0 } : {}),
      ...(minPrice !== undefined || maxPrice !== undefined
        ? { payablePrice: { gte: minPrice, lte: maxPrice } }
        : {}),
    };
    if (admin && q.archived !== undefined)
      where.archivedAt = q.archived === 'true' ? { not: null } : null;
    if (admin && q.saleEnabled !== undefined) where.saleEnabled = q.saleEnabled === 'true';
    if (admin && q.inStock !== undefined)
      where.variants = q.inStock === 'true' ? { some: stockedVariant } : { none: stockedVariant };
    if (q.available === 'true')
      where.AND = { saleEnabled: true, archivedAt: null, variants: { some: stockedVariant } };
    if (q.available === 'false')
      where.AND = {
        OR: [
          { saleEnabled: false },
          { archivedAt: { not: null } },
          { variants: { none: stockedVariant } },
        ],
      };
    const sort: Record<string, Prisma.ProductOrderByWithRelationInput> = {
      default: { id: 'desc' },
      newest: { createdAt: 'desc' },
      cheapest: { price: 'asc' },
      'most-expensive': { price: 'desc' },
      rate: { rating: 'desc' },
      'most-view': { views: 'desc' },
      'fastest-shipping': { shippingLeadDays: 'asc' },
    };
    const [products, total] = await this.db.$transaction([
      this.db.product.findMany({
        where,
        include: productInclude,
        orderBy: [sort[q.sort ?? 'rate'], { id: 'desc' }],
        skip: skip(q),
        take: q.limit,
      }),
      this.db.product.count({ where }),
    ]);
    return pageResult(products.map(presentProduct), total, q);
  }
  async detail(id: number, admin = false) {
    const product = await this.db.product.findFirst({
      where: { id, ...(admin ? {} : { archivedAt: null }) },
      include: productInclude,
    });
    if (!product) fail(404, 'NOT_FOUND', 'Product not found');
    return presentProduct(product);
  }
  async related(id: number) {
    const product = await this.db.product.findFirst({ where: { id, archivedAt: null } });
    if (!product) fail(404, 'NOT_FOUND', 'Product not found');
    const results = await this.db.product.findMany({
      where: { categoryId: product.categoryId, id: { not: id }, archivedAt: null },
      include: productInclude,
      take: 4,
      orderBy: [{ rating: 'desc' }, { id: 'desc' }],
    });
    return pageResult(results.map(presentProduct), results.length, { page: 1, limit: 4 });
  }
  async view(id: number) {
    const updated = await this.db.product.updateMany({
      where: { id, archivedAt: null },
      data: { views: { increment: 1 } },
    });
    if (!updated.count) fail(404, 'NOT_FOUND', 'Product not found');
    return { success: true };
  }
  private choices(options: OptionInput[]) {
    try {
      return combinations(options);
    } catch (error) {
      fail(400, 'INVALID_OPTIONS', error instanceof Error ? error.message : 'Invalid options');
    }
  }
  private async addOptions(tx: Prisma.TransactionClient, id: number, options: OptionInput[]) {
    const variants = this.choices(options);
    const ids = new Map<string, number>();
    for (const option of options) {
      const group = await tx.optionGroup.create({ data: { productId: id, name: option.name } });
      for (const value of option.values) {
        const item = await tx.optionValue.create({ data: { groupId: group.id, value } });
        ids.set(JSON.stringify([option.name, value]), item.id);
      }
    }
    for (const selected of variants)
      await tx.productVariant.create({
        data: {
          productId: id,
          signature: signature(selected),
          values: {
            create: Object.entries(selected).map(([name, value]) => ({
              valueId: ids.get(JSON.stringify([name, value]))!,
            })),
          },
        },
      });
  }
  async create(dto: CreateProductDto) {
    this.choices(dto.options ?? []);
    return this.db.transaction(async (tx) => {
      const { options = [], imageIds = [], description, ...values } = dto;
      const product = await tx.product.create({
        data: {
          ...values,
          description: sanitize(description ?? ''),
          images: { create: imageIds.map((mediaId, position) => ({ mediaId, position })) },
        },
      });
      await this.addOptions(tx, product.id, options);
      return presentProduct(
        await tx.product.findUniqueOrThrow({ where: { id: product.id }, include: productInclude }),
      );
    });
  }
  async update(id: number, dto: UpdateProductDto) {
    if (dto.options) this.choices(dto.options);
    return this.db.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${id} FOR UPDATE`;
      const { options, imageIds, description, ...values } = dto;
      if (options) {
        if (
          await tx.productVariant.count({
            where: {
              productId: id,
              OR: [
                { stock: { not: 0 } },
                { cartItems: { some: {} } },
                { orderItems: { some: {} } },
                { movements: { some: {} } },
              ],
            },
          })
        )
          fail(
            409,
            'VARIANTS_IN_USE',
            'Options cannot be replaced after inventory or cart/order usage',
          );
        await tx.productVariant.deleteMany({ where: { productId: id } });
        await tx.optionGroup.deleteMany({ where: { productId: id } });
        await this.addOptions(tx, id, options);
      }
      if (imageIds) {
        await tx.productImage.deleteMany({ where: { productId: id } });
        await tx.productImage.createMany({
          data: imageIds.map((mediaId, position) => ({ productId: id, mediaId, position })),
        });
      }
      const product = await tx.product.update({
        where: { id },
        data: {
          ...values,
          ...(description !== undefined ? { description: sanitize(description) } : {}),
        },
        include: productInclude,
      });
      return presentProduct(product);
    });
  }
  async archive(id: number) {
    await this.db.product.update({
      where: { id },
      data: { archivedAt: new Date(), saleEnabled: false },
    });
    return { success: true };
  }
  async restore(id: number) {
    const product = await this.db.product.update({
      where: { id, archivedAt: { not: null } },
      data: { archivedAt: null, saleEnabled: false },
      include: productInclude,
    });
    return presentProduct(product);
  }
  async categories(q: TitleQuery) {
    const where: Prisma.CategoryWhereInput = { createdAt: dateRange(q), ...titleSearch(q.search) };
    if (q.search) where.OR?.push({ titleFa: contains(q.search) });
    const [rows, total] = await this.db.$transaction([
      this.db.category.findMany({
        include: { image: true },
        skip: skip(q),
        take: q.limit,
        where,
        orderBy: [...(q.sort ? [titleSort(q.sort)] : []), { id: 'asc' }],
      }),
      this.db.category.count({ where }),
    ]);
    return pageResult(
      rows.map(({ image, ...r }) => ({
        ...r,
        image: image ? { id: image.id, url: mediaUrl(image.filename) } : null,
      })),
      total,
      q,
    );
  }
  createCategory(dto: CategoryDto) {
    return this.db.category.create({ data: dto });
  }
  updateCategory(id: number, dto: UpdateCategoryDto) {
    return this.db.category.update({ where: { id }, data: dto });
  }
  async deleteCategory(id: number) {
    await this.db.category.delete({ where: { id } });
    return { success: true };
  }
  async inventory(id: number, dto: InventoryDto, actorId: string) {
    if (!dto.delta) fail(400, 'INVALID_ADJUSTMENT', 'Inventory adjustment cannot be zero');
    return this.db.transaction(async (tx) => {
      const changed = await tx.productVariant.updateMany({
        where: {
          id,
          ...(dto.delta < 0
            ? { stock: { gte: -dto.delta } }
            : { stock: { lte: 2147483647 - dto.delta } }),
        },
        data: { stock: { increment: dto.delta } },
      });
      if (!changed.count)
        fail(409, 'INVALID_STOCK', 'Variant does not exist or resulting stock is invalid');
      await tx.inventoryMovement.create({
        data: { variantId: id, actorId, type: 'ADJUSTMENT', delta: dto.delta, reason: dto.reason },
      });
      return tx.productVariant.findUniqueOrThrow({
        where: { id },
        select: { id: true, stock: true },
      });
    });
  }
  async inventoryHistory(q: InventoryQuery) {
    const where: Prisma.InventoryMovementWhereInput = {
      createdAt: dateRange(q),
      variantId: q.variantId,
      type: q.type,
    };
    if (q.search)
      where.OR = [{ reason: contains(q.search) }, { variant: { product: titleSearch(q.search) } }];
    const sort: Prisma.InventoryMovementOrderByWithRelationInput = q.sort?.startsWith('delta-')
      ? { delta: q.sort === 'delta-asc' ? 'asc' : 'desc' }
      : dateSort(q.sort);
    const [data, total] = await this.db.$transaction([
      this.db.inventoryMovement.findMany({
        where,
        include: {
          variant: {
            select: {
              product: { select: { id: true, title: true } },
              ...productInclude.variants.include,
            },
          },
        },
        orderBy: [sort, { id: 'desc' }],
        skip: skip(q),
        take: q.limit,
      }),
      this.db.inventoryMovement.count({ where }),
    ]);
    return pageResult(
      data.map(({ variant, ...movement }) => ({
        ...movement,
        productId: variant.product.id,
        productTitle: variant.product.title,
        options: Object.fromEntries(
          variant.values.map(({ value }) => [value.group.name, value.value]),
        ),
      })),
      total,
      q,
    );
  }
  async movements(id: number, q: PageQuery) {
    const [data, total] = await this.db.$transaction([
      this.db.inventoryMovement.findMany({
        where: { variantId: id },
        orderBy: { id: 'desc' },
        skip: skip(q),
        take: q.limit,
      }),
      this.db.inventoryMovement.count({ where: { variantId: id } }),
    ]);
    return pageResult(data, total, q);
  }
}
