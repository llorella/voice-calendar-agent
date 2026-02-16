import { Pool, QueryResult, QueryResultRow } from "pg";
import { config } from "../config";

const pool = new Pool({
  connectionString: config.DATABASE_URL,
  ssl:
    config.NODE_ENV === "production"
      ? {
          rejectUnauthorized: false,
        }
      : undefined,
});

export async function query<T extends QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params);
}

export async function closeDb(): Promise<void> {
  await pool.end();
}

export async function healthcheckDb(): Promise<void> {
  await pool.query("select 1");
}
