import type { Logger } from 'pino';
import { UserModel } from '../modules/users/user.model.ts';

/**
 * Data migrations: small, idempotent steps that bring existing documents up
 * to the current schema. They run with the index migration (pnpm db:migrate,
 * once per deployment, before the new version starts) and at startup outside
 * production. Each step only matches documents that still need it, so
 * running it again changes nothing.
 */
export async function migrateData(logger?: Logger): Promise<void> {
  // ADR-049: the role USER became STUDENT. The raw collection is used on
  // purpose: the model's enum no longer accepts the old value.
  const roles = await UserModel.collection.updateMany(
    { role: 'USER' },
    { $set: { role: 'STUDENT' } },
  );
  if (roles.modifiedCount > 0) {
    logger?.info(
      { event: 'db.migrated.roles', modified: roles.modifiedCount },
      'USER accounts are now STUDENT',
    );
  }
}
