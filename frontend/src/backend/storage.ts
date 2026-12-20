// sql.js 数据库初始化 + 持久化（原生走 Filesystem，浏览器回退 localStorage）

import initSqlJs from "sql.js";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";

const DB_NAME = "knowledge_base.db";

let SQL: any = null;
let dbInstance: any = null;
let dbReady: Promise<any> | null = null;

function isNative(): boolean {
  try {
    return !!(window as any).Capacitor?.isNativePlatform?.();
  } catch {
    return false;
  }
}

async function getSQL(): Promise<any> {
  if (!SQL) {
    SQL = await initSqlJs({ locateFile: () => "/sql-wasm.wasm" });
  }
  return SQL;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as any);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function getDb(): Promise<any> {
  if (!dbReady) {
    dbReady = (async () => {
      const sql = await getSQL();
      try {
        let bytes: Uint8Array | null = null;
        if (isNative()) {
          try {
            const res = await Filesystem.readFile({
              path: DB_NAME,
              directory: Directory.Data,
              encoding: Encoding.UTF8,
            });
            if (res.data) bytes = base64ToBytes(res.data as string);
          } catch {
            /* 文件不存在，全新初始化 */
          }
        } else {
          const b64 = localStorage.getItem("fenbi_db_" + DB_NAME);
          if (b64) bytes = base64ToBytes(b64);
        }
        if (bytes && bytes.length > 0) {
          dbInstance = new sql.Database(bytes);
        } else {
          dbInstance = new sql.Database();
        }
      } catch {
        dbInstance = new sql.Database();
      }
      return dbInstance;
    })();
  }
  return dbReady;
}

export async function persistDb(): Promise<void> {
  if (!dbInstance) return;
  const bytes: Uint8Array = dbInstance.export();
  const b64 = bytesToBase64(bytes);
  if (isNative()) {
    try {
      await Filesystem.writeFile({
        path: DB_NAME,
        data: b64,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
    } catch {
      /* ignore */
    }
  } else {
    try {
      localStorage.setItem("fenbi_db_" + DB_NAME, b64);
    } catch {
      /* ignore */
    }
  }
}

// ── sql.js 轻量封装（仿 Python sqlite3 的 dict row 语义）──

export function dbAll(sql: string, params: any[] = []): any[] {
  const stmt = dbInstance.prepare(sql);
  try {
    stmt.bind(params);
    const rows: any[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

export function dbGet(sql: string, params: any[] = []): any | undefined {
  const rows = dbAll(sql, params);
  return rows.length ? rows[0] : undefined;
}

export function dbRun(sql: string, params: any[] = []): void {
  dbInstance.run(sql, params);
}

export function dbLastId(): number {
  const rows = dbAll("SELECT last_insert_rowid() as id");
  return rows.length ? Number(rows[0].id) : 0;
}
