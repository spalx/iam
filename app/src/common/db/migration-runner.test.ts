import { MigrationInterface, QueryRunner } from 'typeorm';
import { logger } from '@spalx/common-loggers-pkg';

import { MigrateDatabaseOptions, MigrationDataSource } from '@/interfaces/migration-runner.interface';
import { formatDuration, migrateDatabase } from './migration-runner';

const SERVICE = 'iam';
const MINUTE = 60_000;

interface FakeOptions {
  migrations: MigrationInterface[];
  executed?: string[];
  tableExists?: boolean;
}

interface FakeDataSource extends MigrationDataSource {
  destroyed: boolean;
}

interface LogLine {
  level: 'info' | 'warn' | 'error';
  message: string;
  meta: Record<string, unknown>;
}

function migration(name: string, durationMs = 0, error?: Error): MigrationInterface {
  return {
    name,
    up: () =>
      new Promise<void>((resolve, reject) => {
        setTimeout(() => (error ? reject(error) : resolve()), durationMs);
      }),
    down: async () => undefined,
  };
}

// Runs the pending migrations in order, as TypeORM does, stopping at the first that throws.
function fakeDataSource({ migrations, executed = [], tableExists = true }: FakeOptions): FakeDataSource {
  const fake = {
    isInitialized: false,
    destroyed: false,
    options: { type: 'postgres' },
    migrations,
    initialize: async () => {
      fake.isInitialized = true;
      return fake;
    },
    destroy: async () => {
      fake.destroyed = true;
    },
    query: async (sql: string) => {
      if (sql.includes('to_regclass')) {
        return [{ table: tableExists ? 'migrations' : null }];
      }
      return executed.map((name) => ({ name }));
    },
    runMigrations: async () => {
      const ran = [];
      for (const pending of migrations.filter((m) => !executed.includes(m.name as string))) {
        await pending.up({} as QueryRunner);
        ran.push(pending);
      }
      return ran;
    },
  };
  return fake as unknown as FakeDataSource;
}

function run(dataSource: MigrationDataSource, overrides: Partial<MigrateDatabaseOptions> = {}): Promise<number> {
  return migrateDatabase({ service: SERVICE, createDataSource: () => dataSource, ...overrides });
}

// Every logger call, in the order it was made.
function logged(): LogLine[] {
  const levels = ['info', 'warn', 'error'] as const;
  return levels
    .flatMap((level) => {
      const mock = jest.mocked(logger[level]);
      // The mock records (message, meta); winston's overloads type the calls otherwise.
      const calls = mock.mock.calls as unknown as [string, Record<string, unknown>?][];
      return calls.map((args, index) => ({
        order: mock.mock.invocationCallOrder[index],
        line: { level, message: String(args[0]), meta: args[1] ?? {} },
      }));
    })
    .sort((a, b) => a.order - b.order)
    .map(({ line }) => line);
}

function messages(): string[] {
  return logged().map((line) => line.message);
}

describe('migrateDatabase', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: new Date('2026-11-30T10:00:00.000Z') });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should_list_only_the_pending_migrations_in_order', async () => {
    // Arrange
    const dataSource = fakeDataSource({
      migrations: [migration('A1'), migration('B2'), migration('C3')],
      executed: ['A1'],
    });

    // Act
    const result = run(dataSource);
    await jest.runAllTimersAsync();
    const code = await result;

    // Assert
    expect(code).toBe(0);
    expect(logger.info).toHaveBeenCalledWith('migrate: pending migrations', {
      service: SERVICE,
      migrations: ['B2', 'C3'],
    });
  });

  it('should_treat_every_migration_as_pending_when_the_migrations_table_does_not_exist', async () => {
    // Arrange
    const dataSource = fakeDataSource({ migrations: [migration('A1'), migration('B2')], tableExists: false });

    // Act
    const result = run(dataSource);
    await jest.runAllTimersAsync();
    await result;

    // Assert
    expect(logger.info).toHaveBeenCalledWith('migrate: pending migrations', {
      service: SERVICE,
      migrations: ['A1', 'B2'],
    });
  });

  it('should_report_nothing_pending_and_not_run_migrations_when_all_are_applied', async () => {
    // Arrange
    const dataSource = fakeDataSource({ migrations: [migration('A1')], executed: ['A1'] });
    const runMigrations = jest.spyOn(dataSource, 'runMigrations');

    // Act
    const code = await run(dataSource);

    // Assert
    expect(code).toBe(0);
    expect(logger.info).toHaveBeenCalledWith('migrate: nothing pending', { service: SERVICE });
    expect(runMigrations).not.toHaveBeenCalled();
    expect(dataSource.destroyed).toBe(true);
  });

  it('should_report_each_migration_starting_and_finishing_with_its_duration_then_the_total', async () => {
    // Arrange
    const dataSource = fakeDataSource({ migrations: [migration('A1', 2_000), migration('B2', 3_000)] });

    // Act
    const result = run(dataSource);
    await jest.runAllTimersAsync();
    const code = await result;

    // Assert
    expect(code).toBe(0);
    expect(logged()).toEqual([
      { level: 'info', message: 'migrate: connected to the database', meta: { service: SERVICE } },
      { level: 'info', message: 'migrate: pending migrations', meta: { service: SERVICE, migrations: ['A1', 'B2'] } },
      {
        level: 'info',
        message: 'migrate: started migration',
        meta: { service: SERVICE, migration: 'A1', position: '1 of 2' },
      },
      {
        level: 'info',
        message: 'migrate: finished migration',
        meta: { service: SERVICE, migration: 'A1', duration: '2s' },
      },
      {
        level: 'info',
        message: 'migrate: started migration',
        meta: { service: SERVICE, migration: 'B2', position: '2 of 2' },
      },
      {
        level: 'info',
        message: 'migrate: finished migration',
        meta: { service: SERVICE, migration: 'B2', duration: '3s' },
      },
      { level: 'info', message: 'migrate: applied migrations', meta: { service: SERVICE, count: 2, duration: '5s' } },
    ]);
    expect(dataSource.destroyed).toBe(true);
  });

  it('should_name_the_service_on_every_line', async () => {
    // Arrange
    const dataSource = fakeDataSource({ migrations: [migration('A1', 2_000)] });

    // Act
    const result = run(dataSource);
    await jest.runAllTimersAsync();
    await result;

    // Assert
    expect(logged().length).toBeGreaterThan(0);
    expect(logged().every((line) => line.meta.service === SERVICE)).toBe(true);
  });

  it('should_report_a_running_migration_every_minute_until_it_finishes', async () => {
    // Arrange
    const dataSource = fakeDataSource({ migrations: [migration('Slow', 150_000), migration('Fast', 1_000)] });

    // Act
    const result = run(dataSource);
    await jest.advanceTimersByTimeAsync(150_000 + 1_000 + 5 * MINUTE);
    await result;

    // Assert
    const still = logged().filter((line) => line.message === 'migrate: still running');
    expect(still.map((line) => line.meta)).toEqual([
      { service: SERVICE, migration: 'Slow', elapsed: '1m 0s' },
      { service: SERVICE, migration: 'Slow', elapsed: '2m 0s' },
    ]);
    expect(logger.info).toHaveBeenCalledWith('migrate: finished migration', {
      service: SERVICE,
      migration: 'Slow',
      duration: '2m 30s',
    });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('should_name_the_failed_migration_and_its_cause_and_start_none_after_it', async () => {
    // Arrange
    const dataSource = fakeDataSource({
      migrations: [
        migration('A1', 1_000),
        migration('B2', 1_000, new Error('column "x" does not exist')),
        migration('C3'),
      ],
    });

    // Act
    const result = run(dataSource);
    await jest.runAllTimersAsync();
    const code = await result;

    // Assert
    expect(code).toBe(1);
    expect(logger.error).toHaveBeenCalledWith('migrate: migration failed', {
      service: SERVICE,
      migration: 'B2',
      duration: '1s',
      error: 'column "x" does not exist',
    });
    expect(logged().at(-1)).toEqual({
      level: 'error',
      message: 'migrate: failed',
      meta: { service: SERVICE, error: 'B2 failed: column "x" does not exist' },
    });
    expect(logged().some((line) => line.meta.migration === 'C3')).toBe(false);
    expect(dataSource.destroyed).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('should_report_a_failure_outside_any_migration_without_naming_one', async () => {
    // Arrange
    const dataSource = fakeDataSource({ migrations: [migration('A1')] });
    jest.spyOn(dataSource, 'runMigrations').mockRejectedValue(new Error('permission denied for table migrations'));

    // Act
    const code = await run(dataSource);

    // Assert
    expect(code).toBe(1);
    expect(logger.error).toHaveBeenLastCalledWith('migrate: failed', {
      service: SERVICE,
      error: 'permission denied for table migrations',
    });
  });

  it('should_fail_before_connecting_when_the_check_throws', async () => {
    // Arrange
    const createDataSource = jest.fn();

    // Act
    const code = await run(fakeDataSource({ migrations: [] }), {
      check: () => {
        throw new Error('COLUMN_LOOKUP_KEY is not set');
      },
      createDataSource,
    });

    // Assert
    expect(code).toBe(1);
    expect(createDataSource).not.toHaveBeenCalled();
    expect(messages()).toEqual(['migrate: failed']);
    expect(logger.error).toHaveBeenCalledWith('migrate: failed', {
      service: SERVICE,
      error: 'COLUMN_LOOKUP_KEY is not set',
    });
  });

  it('should_retry_the_connection_on_a_new_data_source_until_the_database_accepts_it', async () => {
    // Arrange
    const connected = fakeDataSource({ migrations: [] });
    const refused = (): MigrationDataSource =>
      ({
        isInitialized: false,
        initialize: async () => {
          throw new Error('connect ECONNREFUSED');
        },
      }) as unknown as MigrationDataSource;
    const createDataSource = jest
      .fn()
      .mockImplementationOnce(refused)
      .mockImplementationOnce(refused)
      .mockReturnValue(connected);

    // Act
    const result = run(connected, { createDataSource });
    await jest.runAllTimersAsync();
    const code = await result;

    // Assert
    expect(code).toBe(0);
    expect(createDataSource).toHaveBeenCalledTimes(3);
    expect(jest.mocked(logger.warn).mock.calls as unknown[]).toEqual([
      ['migrate: waiting for the database', { service: SERVICE, attempt: '1 of 30', error: 'connect ECONNREFUSED' }],
      ['migrate: waiting for the database', { service: SERVICE, attempt: '2 of 30', error: 'connect ECONNREFUSED' }],
    ]);
  });

  it('should_give_up_when_the_database_never_accepts_the_connection', async () => {
    // Arrange
    const createDataSource = jest.fn(
      () =>
        ({
          isInitialized: false,
          initialize: async () => {
            throw new Error('getaddrinfo ENOTFOUND iam-db');
          },
        }) as unknown as MigrationDataSource
    );

    // Act
    const result = run(fakeDataSource({ migrations: [] }), {
      createDataSource,
      connectAttempts: 3,
      connectDelayMs: 2_000,
    });
    await jest.runAllTimersAsync();
    const code = await result;

    // Assert
    expect(code).toBe(1);
    expect(createDataSource).toHaveBeenCalledTimes(3);
    expect(logger.error).toHaveBeenLastCalledWith('migrate: failed', {
      service: SERVICE,
      error: 'could not connect to the database after 3 attempts: getaddrinfo ENOTFOUND iam-db',
    });
  });
});

describe('formatDuration', () => {
  it.each([
    [350, '350ms'],
    [2_000, '2s'],
    [252_400, '4m 12s'],
    [3_605_000, '1h 0m 5s'],
  ])('should_format_%dms_as_%s', (ms, expected) => {
    // Act
    const text = formatDuration(ms);

    // Assert
    expect(text).toBe(expected);
  });
});
