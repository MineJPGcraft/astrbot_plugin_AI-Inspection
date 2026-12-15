import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

type BoundValue = string | number | null | Uint8Array;

function normalizeParams(params: unknown[]): BoundValue[] {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    if (typeof p === "number" || typeof p === "string") return p;
    if (p instanceof Uint8Array) return p;
    return String(p);
  });
}

class MockD1PreparedStatement {
  private params: BoundValue[] = [];

  constructor(
    private readonly sqlite: DatabaseSync,
    private readonly query: string
  ) {}

  bind(...values: unknown[]): MockD1PreparedStatement {
    const next = new MockD1PreparedStatement(this.sqlite, this.query);
    next.params = normalizeParams(values);
    return next;
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.sqlite.prepare(this.query);
    const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) {
      return (row[colName] ?? null) as T;
    }
    return { ...row } as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{
    results: T[];
    success: boolean;
    meta: Record<string, unknown>;
  }> {
    const stmt = this.sqlite.prepare(this.query);
    const rows = stmt.all(...this.params) as Array<Record<string, unknown>>;
    return {
      results: rows.map((r) => ({ ...r })) as T[],
      success: true,
      meta: {},
    };
  }

  async run(): Promise<{
    success: boolean;
    meta: { changes: number; last_row_id: number };
  }> {
    const stmt = this.sqlite.prepare(this.query);
    const res = stmt.run(...this.params);
    return {
      success: true,
      meta: {
        changes: Number(res.changes ?? 0),
        last_row_id: Number(res.lastInsertRowid ?? 0),
      },
    };
  }
}

export function createMockD1(options: { skipMigration?: boolean } = {}): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  if (!options.skipMigration) {
    const migrationPath = path.resolve(
      __dirname,
      "../../migrations/0001_init.sql"
    );
    const sql = fs.readFileSync(migrationPath, "utf8");
    sqlite.exec(sql);
  }

  const db = {
    prepare(query: string) {
      return new MockD1PreparedStatement(sqlite, query);
    },
    async batch(statements: MockD1PreparedStatement[]) {
      const results = [];
      for (const st of statements) {
        results.push(await st.run());
      }
      return results;
    },
    async exec(script: string) {
      sqlite.exec(script);
      return { count: 1, duration: 0 };
    },
  };

  return db as unknown as D1Database;
}
