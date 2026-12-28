import { Injectable } from '@nestjs/common';
import { Database } from '../common/database.service';
import { Prisma } from '@prisma/client';
import type { Principal } from '../auth/auth.guard';
import { dateRange, dateSort, contains, isUserId } from '../common/admin-list';
import { fail, pageResult, skip } from '../common/http';
import { presentUser, userSelect } from '../common/presenters';
import { ProfileDto, UserAdminDto, UserQuery } from './users.dto';
@Injectable()
export class UsersService {
  constructor(private readonly db: Database) {}
  async me(id: string) {
    return presentUser(await this.db.user.findUniqueOrThrow({ where: { id }, select: userSelect }));
  }
  async removeAvatar(id: string) {
    return presentUser(
      await this.db.user.update({ where: { id }, data: { avatarId: null }, select: userSelect }),
    );
  }
  async profile(id: string, dto: ProfileDto) {
    return presentUser(
      await this.db.user.update({
        where: { id },
        data: { fullName: dto.fullName?.trim() },
        select: userSelect,
      }),
    );
  }
  async list(q: UserQuery, actorId: string) {
    const where: Prisma.UserWhereInput = {
      createdAt: dateRange(q),
      active: q.active === undefined ? undefined : q.active === 'true',
      role: q.role,
      id: q.excludeSelf === 'true' ? { not: actorId } : undefined,
    };
    if (q.search) {
      const match = contains(q.search);
      where.OR = [{ fullName: match }, { username: match }, { email: match }];
      if (isUserId(q.search.trim())) where.OR.push({ id: q.search.trim() });
    }
    const orderBy: Prisma.UserOrderByWithRelationInput[] = [];
    if (q.sort?.startsWith('name-'))
      orderBy.push({ fullName: q.sort === 'name-asc' ? 'asc' : 'desc' });
    else if (q.sort) orderBy.push(dateSort(q.sort));
    orderBy.push({ id: 'asc' });
    const [users, total] = await this.db.$transaction([
      this.db.user.findMany({
        select: userSelect,
        where,
        orderBy,
        skip: skip(q),
        take: q.limit,
      }),
      this.db.user.count({ where }),
    ]);
    return pageResult(users.map(presentUser), total, q);
  }
  async manage(id: string, dto: UserAdminDto, actor: Principal) {
    if (dto.role === undefined && dto.active === undefined)
      fail(400, 'EMPTY_UPDATE', 'Choose an account status or role');
    return this.db.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE role='ADMIN' ORDER BY id FOR UPDATE`;
      // Another administrator may have revoked the caller while this request waited for the lock.
      const authorized = await tx.session.count({
        where: {
          id: actor.sessionId,
          userId: actor.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          user: { role: 'ADMIN', active: true },
        },
      });
      if (!authorized) fail(403, 'FORBIDDEN', 'Administrator access required');
      const target = await tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });
      if (
        target.role === 'ADMIN' &&
        target.active &&
        (dto.role === 'CUSTOMER' || dto.active === false) &&
        (await tx.user.count({ where: { role: 'ADMIN', active: true } })) <= 1
      )
        fail(409, 'LAST_ADMIN', 'The last active administrator cannot be disabled or demoted');
      if (target.id === actor.id)
        fail(409, 'SELF_MANAGEMENT', 'Administrators cannot manage their own access');
      const user = await tx.user.update({ where: { id }, data: dto, select: userSelect });
      if (dto.active === false || (dto.role !== undefined && target.role !== dto.role))
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      return presentUser(user);
    });
  }
}
