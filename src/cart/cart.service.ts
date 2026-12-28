import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Database } from '../common/database.service';
import { fail } from '../common/http';
import { mediaUrl } from '../common/presenters';
import { lineTotal, netPrice } from '../common/money';
import { CartItemDto, MergeCartDto } from './cart.dto';
export async function lockCart(tx: Prisma.TransactionClient, userId: string) {
  const cart = await tx.cart.upsert({ where: { userId }, create: { userId }, update: {} });
  await tx.$queryRaw`SELECT id FROM "Cart" WHERE id=${cart.id} FOR UPDATE`;
  return tx.cart.findUniqueOrThrow({ where: { id: cart.id } });
}
export const cartInclude = {
  items: {
    include: {
      variant: {
        include: {
          product: {
            include: {
              images: { include: { media: true }, orderBy: { position: 'asc' as const }, take: 1 },
            },
          },
          values: { include: { value: { include: { group: true } } } },
        },
      },
    },
    orderBy: { variantId: 'asc' as const },
  },
} satisfies Prisma.CartInclude;
@Injectable()
export class CartService {
  constructor(private readonly db: Database) {}
  async get(userId: string) {
    const cart = await this.db.cart.findUnique({ where: { userId }, include: cartInclude });
    return this.present(cart?.items ?? [], cart?.requiresResolution ?? false);
  }
  private present(
    items: Pick<
      Prisma.CartGetPayload<{ include: typeof cartInclude }>['items'][number],
      'id' | 'quantity' | 'variantId' | 'variant'
    >[],
    requiresResolution: boolean,
  ) {
    const cartItems = items.map((item) => {
      const { product } = item.variant;
      return {
        id: item.id,
        variantId: item.variantId,
        productId: product.id,
        title: product.title,
        quantity: item.quantity,
        price: product.price.toFixed(2),
        discount: product.discount,
        netUnitPrice: netPrice(product.price, product.discount).toFixed(2),
        lineTotal: lineTotal(product.price, product.discount, item.quantity).toFixed(2),
        stock: item.variant.stock,
        isAvailable:
          !product.archivedAt && product.saleEnabled && item.variant.stock >= item.quantity,
        imageUrl: product.images[0] ? mediaUrl(product.images[0].media.filename) : null,
        options: Object.fromEntries(
          item.variant.values.map((x) => [x.value.group.name, x.value.value]),
        ),
      };
    });
    const total = cartItems.reduce((sum, x) => sum.add(x.lineTotal), new Prisma.Decimal(0));
    return {
      cartItems,
      total: total.toFixed(2),
      currency: 'USD',
      requiresResolution,
    };
  }
  async preview(items: CartItemDto[]) {
    const variants = await this.db.productVariant.findMany({
      where: { id: { in: items.map((item) => item.variantId) }, product: { archivedAt: null } },
      include: cartInclude.items.include.variant.include,
    });
    const rows = variants.map((variant) => ({
      id: variant.id,
      variantId: variant.id,
      variant,
      quantity: items.find((item) => item.variantId === variant.id)!.quantity,
    }));
    return { ...this.present(rows, false), adjusted: rows.length !== items.length };
  }

  async merge(userId: string, { items, mergeId }: MergeCartDto) {
    const adjusted = await this.db.transaction(async (tx) => {
      const cart = await lockCart(tx, userId);
      const receipt = await tx.cartMerge.findUnique({ where: { id: mergeId } });
      if (receipt) {
        if (receipt.cartId !== cart.id) fail(409, 'CART_ALREADY_MERGED', 'Cart already merged');
        return receipt.adjusted;
      }
      if (cart.requiresResolution) return null;
      const current = await tx.cartItem.findMany({ where: { cartId: cart.id } });
      const quantities = new Map(current.map((row) => [row.variantId, row.quantity]));
      const variants = await tx.productVariant.findMany({
        where: {
          id: { in: items.map((item) => item.variantId) },
          product: { archivedAt: null, saleEnabled: true },
        },
        select: { id: true, stock: true },
      });
      const stocks = new Map(variants.map((v) => [v.id, v.stock]));
      let changed = false;
      for (const { variantId, quantity } of items) {
        const previous = quantities.get(variantId) ?? 0;
        const desired = previous + quantity;
        const allowed = Math.min(desired, stocks.get(variantId) ?? 0, 10000);
        if (!previous && quantities.size >= 100) {
          changed = true;
          continue;
        }
        if (allowed < desired) changed = true;
        if (allowed <= previous) continue;
        await tx.cartItem.upsert({
          where: { cartId_variantId: { cartId: cart.id, variantId } },
          create: { cartId: cart.id, variantId, quantity: allowed },
          update: { quantity: allowed },
        });
        quantities.set(variantId, allowed);
      }
      await tx.cartMerge.create({ data: { id: mergeId, cartId: cart.id, adjusted: changed } });
      return changed;
    });
    return { ...(await this.get(userId)), adjusted: adjusted ?? false, merged: adjusted !== null };
  }

  async add(userId: string, dto: CartItemDto) {
    return this.change(userId, dto.variantId, dto.quantity, true);
  }
  async change(userId: string, variantId: number, quantity: number, add = false) {
    await this.db.transaction(async (tx) => {
      const cart = await lockCart(tx, userId);
      const existing = await tx.cartItem.findUnique({
        where: { cartId_variantId: { cartId: cart.id, variantId } },
      });
      if (!add && !existing) fail(404, 'NOT_FOUND', 'Cart item not found');
      if (!existing && (await tx.cartItem.count({ where: { cartId: cart.id } })) >= 100)
        fail(400, 'CART_LIMIT', 'A cart supports at most 100 different items');
      const variant = await tx.productVariant.findUnique({
        where: { id: variantId },
        include: { product: true },
      });
      const desired = quantity + (add ? (existing?.quantity ?? 0) : 0);
      if (!variant || variant.product.archivedAt || !variant.product.saleEnabled)
        fail(409, 'PRODUCT_UNAVAILABLE', 'Product is unavailable');
      if (desired > 10000 || variant.stock < desired)
        fail(409, 'INSUFFICIENT_STOCK', 'Requested quantity is unavailable');
      await tx.cartItem.upsert({
        where: { cartId_variantId: { cartId: cart.id, variantId } },
        create: { cartId: cart.id, variantId, quantity: desired },
        update: { quantity: desired },
      });
    });
    return this.get(userId);
  }
  async remove(userId: string, variantId?: number) {
    await this.db.transaction(async (tx) => {
      const cart = await lockCart(tx, userId);
      await tx.cartItem.deleteMany({
        where: { cartId: cart.id, ...(variantId === undefined ? {} : { variantId }) },
      });
      if (variantId === undefined)
        await tx.cart.update({ where: { id: cart.id }, data: { requiresResolution: false } });
    });
    return this.get(userId);
  }
}
