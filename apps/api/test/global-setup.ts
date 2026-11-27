import { migrate } from '../src/cli/migrate';

// Tests need a real Postgres (RLS is the thing under test; mocks would prove nothing).
export default async function () {
  const owner = process.env.MIGRATE_DATABASE_URL;
  if (!owner || !process.env.DATABASE_URL) {
    throw new Error('Set DATABASE_URL (app_user) and MIGRATE_DATABASE_URL (owner). See README: `npm run test:docker`.');
  }
  await migrate(owner, process.env.APP_DB_PASSWORD ?? 'apppw');
}
