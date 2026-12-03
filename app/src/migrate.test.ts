import { migrateDatabase } from '@/common/db/migration-runner';

jest.mock('@/common/db/migration-runner', () => ({ migrateDatabase: jest.fn() }));

const migrateDatabaseMock = migrateDatabase as jest.MockedFunction<typeof migrateDatabase>;

async function runEntryPoint(exitCode: number): Promise<jest.SpyInstance> {
  migrateDatabaseMock.mockResolvedValue(exitCode);
  const exit = jest.spyOn(process, 'exit').mockImplementation(((): undefined => undefined) as never);

  await jest.isolateModulesAsync(async () => {
    await import('./migrate');
  });
  await new Promise(setImmediate);
  return exit;
}

describe('migrate entry point', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should_migrate_iam_with_no_check_before_connecting', async () => {
    // Act
    await runEntryPoint(0);

    // Assert
    const options = migrateDatabaseMock.mock.calls[0][0];
    expect(options.service).toBe('iam');
    expect(options.check).toBeUndefined();
  });

  it('should_build_a_new_data_source_from_the_service_config_each_time', async () => {
    // Act
    await runEntryPoint(0);

    // Assert
    const { createDataSource } = migrateDatabaseMock.mock.calls[0][0];
    const first = createDataSource();
    expect(createDataSource()).not.toBe(first);
    expect(first.options.type).toBe('postgres');
  });

  it.each([0, 1])('should_exit_with_the_code_%d_the_migration_returns', async (code) => {
    // Act
    const exit = await runEntryPoint(code);

    // Assert
    expect(exit).toHaveBeenCalledWith(code);
  });
});
