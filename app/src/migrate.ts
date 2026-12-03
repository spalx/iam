import 'reflect-metadata';
import { DataSource } from 'typeorm';

import config from '@/config/db.config';
import { migrateDatabase } from '@/common/db/migration-runner';

// Applies pending migrations and exits, without starting the service. A deploy runs it from the new
// image before it replaces the running container.
async function main(): Promise<void> {
  const exitCode = await migrateDatabase({
    service: 'iam',
    createDataSource: (): DataSource => new DataSource(config),
  });
  process.exit(exitCode);
}

void main();
