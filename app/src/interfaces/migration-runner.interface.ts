import { DataSource } from 'typeorm';

export type MigrationDataSource = Pick<
  DataSource,
  'initialize' | 'destroy' | 'isInitialized' | 'migrations' | 'runMigrations' | 'query' | 'options'
>;

export interface MigrateDatabaseOptions {
  service: string;
  createDataSource: () => MigrationDataSource;
  // Runs before anything connects: whatever the service's start checks before it migrates.
  check?: () => void;
  connectAttempts?: number;
  connectDelayMs?: number;
  heartbeatMs?: number;
}
