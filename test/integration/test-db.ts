import pg from "pg";

const TEST_SUFFIX = "_test";

/** Dedicated test database URL: explicit TEST_DATABASE_URL, else DATABASE_URL with a "_test" database name. */
export function resolveTestDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.TEST_DATABASE_URL) return assertSeparate(env.TEST_DATABASE_URL, env.DATABASE_URL);
  if (!env.DATABASE_URL) return null;
  const url = new URL(env.DATABASE_URL);
  url.pathname = `${url.pathname}${TEST_SUFFIX}`;
  return url.toString();
}

function assertSeparate(testUrl: string, appUrl: string | undefined): string {
  if (appUrl && databaseName(testUrl) === databaseName(appUrl) && new URL(testUrl).host === new URL(appUrl).host) {
    throw new Error("TEST_DATABASE_URL must not point at the application database (DATABASE_URL)");
  }
  return testUrl;
}

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
}

/** Creates the test database on the server if it does not exist yet. */
export async function ensureTestDatabase(testUrl: string): Promise<void> {
  const name = databaseName(testUrl);
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`Unsafe test database name: ${name}`);
  const admin = new URL(testUrl);
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (!rowCount) await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
}
