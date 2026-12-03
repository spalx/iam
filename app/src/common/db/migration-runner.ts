import { MigrationInterface, QueryRunner } from 'typeorm';
import { logger } from '@spalx/common-loggers-pkg';

import {
  DEFAULT_MIGRATIONS_TABLE,
  MIGRATE_CONNECT_ATTEMPTS,
  MIGRATE_CONNECT_DELAY_MS,
  MIGRATE_HEARTBEAT_MS,
} from '@/common/constants/migration-runner.constants';
import { MigrateDatabaseOptions, MigrationDataSource } from '@/interfaces/migration-runner.interface';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function migrationName(migration: MigrationInterface): string {
  return migration.name || migration.constructor.name;
}

export function formatDuration(ms: number): string {
  if (ms < 1_000) {
    return `${ms}ms`;
  }

  const totalSeconds = Math.round(ms / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

// A failed initialize() is never retried on the same DataSource: a new one is built for each attempt.
async function connect(options: MigrateDatabaseOptions): Promise<MigrationDataSource> {
  const attempts = options.connectAttempts ?? MIGRATE_CONNECT_ATTEMPTS;
  const delayMs = options.connectDelayMs ?? MIGRATE_CONNECT_DELAY_MS;

  for (let attempt = 1; ; attempt++) {
    const dataSource = options.createDataSource();
    try {
      await dataSource.initialize();
      logger.info('migrate: connected to the database', { service: options.service });
      return dataSource;
    } catch (error) {
      if (attempt >= attempts) {
        throw new Error(`could not connect to the database after ${attempts} attempts: ${errorMessage(error)}`, {
          cause: error,
        });
      }
      logger.warn('migrate: waiting for the database', {
        service: options.service,
        attempt: `${attempt} of ${attempts}`,
        error: errorMessage(error),
      });
      await sleep(delayMs);
    }
  }
}

async function executedMigrationNames(dataSource: MigrationDataSource): Promise<Set<string>> {
  const table = dataSource.options.migrationsTableName ?? DEFAULT_MIGRATIONS_TABLE;
  const [{ table: found }] = await dataSource.query<{ table: string | null }[]>('SELECT to_regclass($1) AS "table"', [
    table,
  ]);
  if (!found) {
    return new Set();
  }

  const rows = await dataSource.query<{ name: string }[]>(`SELECT "name" FROM "${table}"`);
  return new Set(rows.map((row) => row.name));
}

async function runPending(dataSource: MigrationDataSource, service: string, heartbeatMs: number): Promise<void> {
  const executed = await executedMigrationNames(dataSource);
  const pending = dataSource.migrations.filter((migration) => !executed.has(migrationName(migration)));

  if (pending.length === 0) {
    logger.info('migrate: nothing pending', { service });
    return;
  }

  logger.info('migrate: pending migrations', { service, migrations: pending.map(migrationName) });

  let failed: string | null = null;
  pending.forEach((migration, index) => {
    const name = migrationName(migration);
    const position = `${index + 1} of ${pending.length}`;
    const up = migration.up.bind(migration);

    // TypeORM calls up() on these same instances, inside each migration's own transaction.
    migration.up = async (queryRunner: QueryRunner): Promise<void> => {
      const startedAt = Date.now();
      logger.info('migrate: started migration', { service, migration: name, position });
      const heartbeat = setInterval(() => {
        logger.info('migrate: still running', {
          service,
          migration: name,
          elapsed: formatDuration(Date.now() - startedAt),
        });
      }, heartbeatMs);

      try {
        await up(queryRunner);
        logger.info('migrate: finished migration', {
          service,
          migration: name,
          duration: formatDuration(Date.now() - startedAt),
        });
      } catch (error) {
        failed = name;
        logger.error('migrate: migration failed', {
          service,
          migration: name,
          duration: formatDuration(Date.now() - startedAt),
          error: errorMessage(error),
        });
        throw error;
      } finally {
        clearInterval(heartbeat);
      }
    };
  });

  const startedAt = Date.now();
  try {
    await dataSource.runMigrations();
  } catch (error) {
    throw new Error(failed ? `${failed} failed: ${errorMessage(error)}` : errorMessage(error), { cause: error });
  }

  logger.info('migrate: applied migrations', {
    service,
    count: pending.length,
    duration: formatDuration(Date.now() - startedAt),
  });
}

// Applies a service's pending migrations, logging its progress for a deploy log. Returns the process exit
// code: 0 when everything pending was applied, 1 otherwise.
export async function migrateDatabase(options: MigrateDatabaseOptions): Promise<number> {
  let dataSource: MigrationDataSource | null = null;
  try {
    options.check?.();
    dataSource = await connect(options);
    await runPending(dataSource, options.service, options.heartbeatMs ?? MIGRATE_HEARTBEAT_MS);
    return 0;
  } catch (error) {
    logger.error('migrate: failed', { service: options.service, error: errorMessage(error) });
    return 1;
  } finally {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  }
}
