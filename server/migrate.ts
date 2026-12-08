import { config } from 'dotenv';
import { createDatabase } from './db';
import { provisionConfiguredUsers } from './auth';
import { TurtleWatchRepository } from './repository';

config({ quiet: true });
const migration = config({ path: '.env.migrations', quiet: true });
const databaseUrl = process.env.MIGRATION_DATABASE_URL ?? migration.parsed?.DATABASE_URL;
if (!databaseUrl) throw new Error('Supply MIGRATION_DATABASE_URL or the ignored .env.migrations file.');

const db = await createDatabase({ databaseUrl, driver: 'pg', migrate: true });
try {
  await provisionConfiguredUsers(new TurtleWatchRepository(db));
  console.log('Database migrations verified.');
} finally {
  await db.close();
}
