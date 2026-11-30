// Schema 迁移（设计报告 4.6）：按 meta.schemaVersion 逐版本执行
import { Car, Category, User } from '../types/models';
import { StorageAdapter } from './storage.adapter';

type UserSeed = Omit<User, 'sourceId' | 'sourcePlatform' | 'createdAt' | 'updatedAt' | 'deleted'>;

const DEFAULT_USER: UserSeed = {
  openid: '',
  nickname: '',
  avatarUrl: '',
  remindEnabled: true,
  skin: 'a',
  reminderSentCount: 0,
  memberLevel: 'free',
  memberExpireAt: 0,
  appLockEnabled: false,
  appLockPin: '',
  lastPulledAt: 0,
  pinnedCarId: '',
  categoriesSeeded: false
};

/** v1 -> v1.1：新增 User 实体 */
function migrate_v1_to_v11(adapter: StorageAdapter): void {
  if (!adapter.getUser()) {
    adapter.setUser({
      ...DEFAULT_USER,
      sourceId: 'mp:user:default',
      sourcePlatform: 'mp',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      deleted: false
    });
  }
}

/** v1.1 -> v1.2：Car 回填 initMileages = 0 */
function migrate_v11_to_v12(adapter: StorageAdapter): void {
  const cars = adapter.list<Car>('cars');
  for (const car of cars) {
    if (car.initMileages === undefined || car.initMileages === null) {
      car.initMileages = 0;
      car.updatedAt = Date.now();
      adapter.update('cars', car);
    }
  }
}

/** v1.2 -> v1.3：Car 回填保养提醒阈值（默认 500km / 15 天） */
function migrate_v12_to_v13(adapter: StorageAdapter): void {
  const cars = adapter.list<Car>('cars');
  for (const car of cars) {
    let changed = false;
    if (car.maintainSoonMileage === undefined || car.maintainSoonMileage === null) {
      car.maintainSoonMileage = 500;
      changed = true;
    }
    if (car.maintainSoonDays === undefined || car.maintainSoonDays === null) {
      car.maintainSoonDays = 15;
      changed = true;
    }
    if (changed) {
      car.updatedAt = Date.now();
      adapter.update('cars', car);
    }
  }
}

/** v1.3 -> v1.4：User 回填置顶车辆字段 */
function migrate_v13_to_v14(adapter: StorageAdapter): void {
  const user = adapter.getUser();
  if (!user) return;
  if (user.pinnedCarId === undefined || user.pinnedCarId === null) {
    user.pinnedCarId = '';
    user.updatedAt = Date.now();
    adapter.setUser(user);
  }
}

/** v1.4 -> v1.5：Category 回填 sortOrder（预设/自定义各自按现有顺序编号） */
function migrate_v14_to_v15(adapter: StorageAdapter): void {
  const cats = adapter.list<Category>('categories').filter(c => !c.deleted);
  const groups = [cats.filter(c => c.isPreset), cats.filter(c => !c.isPreset)];
  const now = Date.now();
  for (const group of groups) {
    group.forEach((c, i) => {
      if (c.sortOrder === undefined || c.sortOrder === null) {
        c.sortOrder = i;
        c.updatedAt = now;
        adapter.update('categories', c);
      }
    });
  }
}

/** v1.5 -> v1.6：User 回填皮肤（默认 a 极简线稿） */
function migrate_v15_to_v16(adapter: StorageAdapter): void {
  const user = adapter.getUser();
  if (!user) return;
  if (user.skin === undefined || user.skin === null) {
    user.skin = 'a';
    user.updatedAt = Date.now();
    adapter.setUser(user);
  }
}

const MIGRATIONS: Array<(adapter: StorageAdapter) => void> = [
  migrate_v1_to_v11,
  migrate_v11_to_v12,
  migrate_v12_to_v13,
  migrate_v13_to_v14,
  migrate_v14_to_v15,
  migrate_v15_to_v16
];

/** 启动时执行全部待迁移版本；返回迁移到的目标版本号 */
export function runMigrations(adapter: StorageAdapter): number {
  const meta = adapter.getMeta<{ schemaVersion?: number; schemaDowngraded?: boolean }>();
  const raw = meta.schemaVersion;
  // 旧数据没有这个字段时按 v1；但 0 / 负数 / 非整数会让下面的索引变成 -1 或小数，
  // MIGRATIONS 取到 undefined 后调用会抛 TypeError，直接卡住启动。
  let current =
    typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;

  /**
   * 降级安装（用户装回旧版本）时，库里可能留着**更高**的 schemaVersion。
   *
   * 原来直接把它原样写回，于是 `current > LATEST`，`for` 循环一次都不跑，
   * 之后**所有新迁移永久跳过**——数据结构再也升不上去。
   * 这里夹到上限，并记一个标记，便于排查「为什么这库的版本号看起来退回去了」。
   */
  const downgraded = current > LATEST_SCHEMA_VERSION;
  if (downgraded) current = LATEST_SCHEMA_VERSION;

  for (let i = current - 1; i < MIGRATIONS.length; i++) {
    MIGRATIONS[i](adapter);
    current = i + 2; // 版本号从 1 起，迁移函数索引 0 对应 v1->v1.1
  }
  adapter.setMeta({
    ...meta,
    schemaVersion: current,
    ...(downgraded ? { schemaDowngraded: true } : {})
  });
  return current;
}

/** 当前最新 schema 版本 */
export const LATEST_SCHEMA_VERSION = MIGRATIONS.length + 1;
