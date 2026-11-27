import { randomUUID } from "node:crypto";
import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { mysqlOptions } from "./connection.mjs";

type Row = Record<string, unknown>;
type Parameter = string | number | boolean | Buffer | Date | null;
type Executor = Pool | PoolConnection;

export interface QueryResult<T = Row> {
  results: T[];
  meta: { changes: number };
}

export class PreparedStatement {
  constructor(
    private readonly client: Executor,
    readonly sql: string,
    readonly parameters: Parameter[] = [],
  ) {}

  bind(...values: Parameter[]): PreparedStatement {
    return new PreparedStatement(this.client, this.sql, values);
  }

  async run<T = Row>(): Promise<QueryResult<T>> {
    const [data] = await this.client.execute<RowDataPacket[] | ResultSetHeader>(this.sql, this.parameters);
    if (Array.isArray(data)) return { results: data as T[], meta: { changes: 0 } };
    return { results: [], meta: { changes: data.affectedRows } };
  }

  all<T = Row>(): Promise<QueryResult<T>> {
    return this.run<T>();
  }

  async first<T = Row>(column?: string): Promise<T | null> {
    const { results } = await this.all<Row>();
    if (!results.length) return null;
    return (column === undefined ? results[0] : results[0][column] ?? null) as T | null;
  }
}

export function isDuplicateKey(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ER_DUP_ENTRY";
}

function lockConflict(error: unknown): boolean {
  return error instanceof Error && "code" in error &&
    (error.code === "ER_LOCK_DEADLOCK" || error.code === "ER_LOCK_WAIT_TIMEOUT");
}

export class PlatformDatabase {
  constructor(private readonly pool: Pool, private readonly connection?: PoolConnection) {}

  prepare(sql: string): PreparedStatement {
    return new PreparedStatement(this.connection ?? this.pool, sql);
  }

  batch<T = Row>(statements: readonly PreparedStatement[]): Promise<QueryResult<T>[]> {
    return this.transaction(async (tx) => {
      const results = [];
      for (const statement of statements) {
        results.push(await tx.prepare(statement.sql).bind(...statement.parameters).run<T>());
      }
      return results;
    });
  }

  // The callback can be replayed after an InnoDB lock conflict. Dispatch network work after commit.
  async transaction<T>(work: (tx: PlatformDatabase) => Promise<T>): Promise<T> {
    if (this.connection) {
      const point = "lc_" + randomUUID().replaceAll("-", "");
      await this.connection.query("SAVEPOINT " + point);
      try {
        const result = await work(this);
        await this.connection.query("RELEASE SAVEPOINT " + point);
        return result;
      } catch (error) {
        // A deadlock may already have rolled back the whole transaction.
        await this.connection.query("ROLLBACK TO SAVEPOINT " + point).catch(() => {});
        throw error;
      }
    }
    for (let attempt = 0; ; attempt++) {
      const connection = await this.pool.getConnection();
      let committing = false;
      try {
        await connection.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
        await connection.beginTransaction();
        const result = await work(new PlatformDatabase(this.pool, connection));
        committing = true;
        await connection.commit();
        return result;
      } catch (error) {
        await connection.rollback().catch(() => connection.destroy());
        if (committing || attempt >= 2 || !lockConflict(error)) throw error;
      } finally {
        connection.release();
      }
    }
  }
}

// A Next.js development reload can evaluate the module again in the same Node process.
const local = globalThis as typeof globalThis & { lengchuangPlatformDb?: PlatformDatabase };
export function getDb(): PlatformDatabase {
  return local.lengchuangPlatformDb ??= new PlatformDatabase(mysql.createPool(mysqlOptions()));
}
