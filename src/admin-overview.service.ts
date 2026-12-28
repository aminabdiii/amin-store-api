import { Injectable } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { dateRange, DateRangeQuery } from './common/admin-list';
import { stockedVariant } from './common/variants';
import { Database } from './common/database.service';

@Injectable()
export class AdminOverviewService {
  constructor(private readonly db: Database) {}

  async overview(q: DateRangeQuery) {
    const createdAt = dateRange(q);
    const included = { createdAt, status: { not: OrderStatus.CANCELLED } };
    return this.db.$transaction(
      async (tx) => {
        const byStatus = await tx.order.groupBy({
          by: ['status'],
          where: { createdAt },
          _count: { _all: true },
        });
        const orders: Record<OrderStatus, number> = {
          PLACED: 0,
          PROCESSING: 0,
          SHIPPED: 0,
          DELIVERED: 0,
          CANCELLED: 0,
        };
        for (const row of byStatus) orders[row.status] = row._count._all;
        const value = await tx.order.aggregate({ where: included, _sum: { total: true } });
        // Group by stable identity so a title change never splits a product's sales.
        const top = await tx.orderItem.groupBy({
          by: ['productId'],
          where: { order: included, productId: { not: null } },
          _sum: { quantity: true },
          orderBy: [{ _sum: { quantity: 'desc' } }, { productId: 'asc' }],
          take: 5,
        });
        const titles = await tx.product.findMany({
          where: { id: { in: top.map((x) => x.productId!) } },
          select: { id: true, title: true },
        });
        return {
          activeCustomers: await tx.user.count({ where: { role: 'CUSTOMER', active: true } }),
          products: await tx.product.count({ where: { archivedAt: null } }),
          outOfStock: await tx.product.count({
            where: { archivedAt: null, variants: { none: stockedVariant } },
          }),
          pendingReviews: await tx.review.count({ where: { approved: false } }),
          orders,
          orderValue: value._sum.total?.toFixed(2) ?? '0.00',
          currency: 'USD',
          topProducts: top.map(({ productId, _sum }) => ({
            productId,
            title: titles.find((x) => x.id === productId)!.title,
            quantity: _sum.quantity,
          })),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
