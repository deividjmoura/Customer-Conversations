import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

export function parsePostgresConnectionString(raw) {
  if (typeof raw !== "string" || !raw.trim()) throw new Error("missing_database_url");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("invalid_database_url");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username || !url.pathname.slice(1)) {
    throw new Error("invalid_database_url");
  }
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: "require",
    PGAPPNAME: "customer-conversations-backup",
  };
}

export function safeStorageObjectPath(prefix, name) {
  if (typeof name !== "string" || !name.trim() || name.includes("\\") || name.includes("\0") || name.startsWith("/")) {
    throw new Error("invalid_storage_object_path");
  }
  const joined = [prefix, name].filter(Boolean).join("/");
  const segments = joined.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("invalid_storage_object_path");
  }
  return segments.join("/");
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * Exporta todos os objetos de um bucket privado para um diretório local.
 * A listagem é paginada e os downloads são sequenciais para limitar memória
 * e pressão sobre o Data API. Nenhum caminho/arquivo é impresso em logs.
 * @param {object} options
 * @param {number} [options.limit]
 * @param {(progress: { files: number, bytes: number }) => void} [options.onProgress]
 */
export async function exportStorageBucket(storage, bucket, destinationDir, options = {}) {
  const { limit = 100, onProgress = () => {} } = options;
  if (!storage || typeof storage.from !== "function" || typeof storage.listBuckets !== "function") {
    throw new Error("invalid_storage_client");
  }
  if (typeof bucket !== "string" || !bucket.trim()) throw new Error("invalid_storage_bucket");
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error("invalid_storage_page_size");

  const bucketResult = await storage.listBuckets();
  if (bucketResult.error) throw new Error("storage_bucket_listing_failed");
  const bucketInfo = (bucketResult.data ?? []).find((item) => item.name === bucket);
  if (!bucketInfo) throw new Error("storage_bucket_not_found");

  const root = resolve(destinationDir);
  await mkdir(root, { recursive: true });
  const visitedPrefixes = new Set();
  const files = [];
  let totalBytes = 0;

  async function walk(prefix) {
    if (visitedPrefixes.has(prefix)) throw new Error("storage_folder_cycle");
    visitedPrefixes.add(prefix);
    let offset = 0;

    while (true) {
      const { data, error } = await storage.from(bucket).list(prefix, {
        limit,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error || !Array.isArray(data)) throw new Error("storage_object_listing_failed");
      if (data.length === 0) break;

      for (const item of data) {
        const objectPath = safeStorageObjectPath(prefix, item?.name);
        if (item.id === null && item.metadata === null) {
          await walk(objectPath);
          continue;
        }

        const downloaded = await storage.from(bucket).download(objectPath);
        if (downloaded.error || !downloaded.data || typeof downloaded.data.arrayBuffer !== "function") {
          throw new Error("storage_object_download_failed");
        }

        const bytes = Buffer.from(await downloaded.data.arrayBuffer());
        const target = resolve(root, ...objectPath.split("/"));
        if (!target.startsWith(root + sep)) throw new Error("storage_object_path_escape");
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, bytes, { flag: "wx" });

        const record = {
          path: objectPath,
          size: bytes.length,
          contentType: downloaded.data.type || item.metadata?.mimetype || null,
          updatedAt: item.updated_at ?? null,
          eTag: item.metadata?.eTag ?? null,
          sha256: sha256(bytes),
        };
        files.push(record);
        totalBytes += bytes.length;
        onProgress({ files: files.length, bytes: totalBytes });
      }

      if (data.length < limit) break;
      offset += data.length;
    }
  }

  await walk("");
  return { bucket: bucketInfo, files, totalBytes };
}
