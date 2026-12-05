import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportStorageBucket, parsePostgresConnectionString, safeStorageObjectPath } from "./backup-utils.mjs";

describe("production backup utilities", () => {
  it("parses the database URL into libpq environment variables without exposing the password", () => {
    const parsed = parsePostgresConnectionString(
      "postgresql://backup_user:p%40ss%3Aword@db.example.supabase.co:5432/postgres?sslmode=require",
    );
    expect(parsed).toMatchObject({
      PGHOST: "db.example.supabase.co",
      PGPORT: "5432",
      PGUSER: "backup_user",
      PGPASSWORD: "p@ss:word",
      PGDATABASE: "postgres",
      PGSSLMODE: "require",
    });
  });

  it("rejects non-PostgreSQL or malformed connection strings", () => {
    expect(() => parsePostgresConnectionString("https://example.com")).toThrow("invalid_database_url");
    expect(() => parsePostgresConnectionString("")).toThrow("missing_database_url");
  });

  it("rejects traversal and unsafe Storage object paths", () => {
    expect(() => safeStorageObjectPath("", "../secret.txt")).toThrow("invalid_storage_object_path");
    expect(() => safeStorageObjectPath("folder", "nested/../../secret.txt")).toThrow("invalid_storage_object_path");
    expect(() => safeStorageObjectPath("", "/absolute.txt")).toThrow("invalid_storage_object_path");
    expect(safeStorageObjectPath("folder", "image.jpg")).toBe("folder/image.jpg");
  });

  it("recursively exports and paginates bucket objects with hashes and metadata", async () => {
    const destination = await mkdtemp(join(tmpdir(), "cc-backup-test-"));
    const contents = new Map([
      ["nested/photo.jpg", "photo-bytes"],
      ["root.txt", "root-bytes"],
    ]);
    const entries = {
      "": [
        { name: "nested", id: null, metadata: null },
        { name: "root.txt", id: "object-root", metadata: { mimetype: "text/plain" }, updated_at: "2026-12-05T00:00:00Z" },
      ],
      nested: [
        { name: "photo.jpg", id: "object-photo", metadata: { mimetype: "image/jpeg" }, updated_at: "2026-12-05T00:00:00Z" },
      ],
    };
    const storage = {
      listBuckets: async () => ({ data: [{ name: "whatsapp-media", public: false }], error: null }),
      from: (bucket: string) => ({
        list: async (prefix: string, options: { limit: number; offset: number }) => ({
          data: (bucket === "whatsapp-media" ? entries[prefix as keyof typeof entries] ?? [] : [])
            .slice(options.offset, options.offset + options.limit),
          error: null,
        }),
        download: async (path: string) => ({
          data: new Blob([contents.get(path)!], { type: path.endsWith(".jpg") ? "image/jpeg" : "text/plain" }),
          error: null,
        }),
      }),
    };
    const progress: Array<{ files: number; bytes: number }> = [];

    try {
      const result = await exportStorageBucket(storage as never, "whatsapp-media", destination, {
        limit: 1,
        onProgress: (value) => progress.push(value),
      });
      expect(result.bucket.public).toBe(false);
      expect(result.files.map((file) => file.path).sort()).toEqual(["nested/photo.jpg", "root.txt"]);
      expect(result.totalBytes).toBe(Buffer.byteLength(contents.get("nested/photo.jpg")!) + Buffer.byteLength(contents.get("root.txt")!));
      expect(result.files.find((file) => file.path === "nested/photo.jpg")?.sha256)
        .toBe(createHash("sha256").update(contents.get("nested/photo.jpg")!).digest("hex"));
      expect(await readFile(join(destination, "nested", "photo.jpg"), "utf8")).toBe(contents.get("nested/photo.jpg"));
      expect(await readFile(join(destination, "root.txt"), "utf8")).toBe(contents.get("root.txt"));
      expect(progress).toHaveLength(2);
    } finally {
      await rm(destination, { recursive: true, force: true });
    }
  });
});
