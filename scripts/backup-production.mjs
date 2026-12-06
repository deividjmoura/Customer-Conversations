#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { exportStorageBucket, parsePostgresConnectionString } from "../src/lib/backup/backup-utils.mjs";

process.umask(0o077);

// Schemas gerenciados pelo Supabase que NÃO fazem parte do backup do
// produto. O dump é feito por exclusão: evita nomear o schema `public`
// explicitamente (o que faria o pg_dump emitir `CREATE SCHEMA public`,
// falhando -- de forma não fatal -- ao restaurar em um banco novo que
// já possui o schema public por padrão, fazendo o pg_restore sair com
// código 1). Mantém `public` e `private` (e quaisquer schemas próprios
// do projeto) sem a emissão redundante do schema public.
const SUPABASE_MANAGED_SCHEMAS = [
  "auth",
  "storage",
  "realtime",
  "graphql",
  "net",
  "pgbouncer",
];

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function runCommand(command, args, { env = process.env, stdoutFile = null } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    child.stderr.resume();
    let output;
    let outputDone = Promise.resolve();
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      output?.destroy();
      rejectPromise(error);
    };

    if (stdoutFile) {
      output = createWriteStream(stdoutFile, { flags: "wx", mode: 0o600 });
      outputDone = new Promise((resolveOutput, rejectOutput) => {
        output.once("finish", resolveOutput);
        output.once("error", rejectOutput);
      });
      outputDone.catch(() => {});
      child.stdout.pipe(output);
      output.on("error", fail);
    } else {
      child.stdout.resume();
    }

    child.on("error", () => fail(new Error(`${command}_not_available`)));
    child.on("close", async (code) => {
      if (settled) return;
      if (output) {
        try {
          await outputDone;
        } catch {
          fail(new Error(`${command}_output_failed`));
          return;
        }
      }
      if (code !== 0) {
        fail(new Error(`${command}_failed_${code ?? "unknown"}`));
        return;
      }
      settled = true;
      resolvePromise();
    });
  });
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

function required(env, key) {
  const value = env[key]?.trim();
  if (!value) throw new Error(`missing_${key.toLowerCase()}`);
  return value;
}

export async function createProductionBackup({
  env = process.env,
  includeStorage = process.argv.includes("--include-storage"),
  verify = process.argv.includes("--verify"),
  run = runCommand,
  createSupabaseClient = createClient,
  now = new Date(),
} = {}) {
  const databaseUrl = required(env, "SUPABASE_DB_URL");
  const supabaseUrl = required(env, "NEXT_PUBLIC_SUPABASE_URL");
  const railwayProject = required(env, "RAILWAY_PROJECT_ID");
  const ageRecipient = required(env, "BACKUP_AGE_RECIPIENT");
  if (!/^age1[0-9a-z]+$/i.test(ageRecipient)) throw new Error("invalid_age_recipient");

  const railwayEnvironment = env.RAILWAY_ENVIRONMENT?.trim() || "production";
  const railwayService = env.RAILWAY_SERVICE?.trim() || "whatsapp-baileys";
  const whatsappDataDir = env.WHATSAPP_DATA_DIR?.trim() || "/app/data";
  const outputDir = resolve(env.BACKUP_OUTPUT_DIR?.trim() || join(homedir(), ".local", "share", "customer-conversations", "backups"));
  const timestamp = now.toISOString().replace(/[:.]/g, "-");
  const encryptedPath = join(outputDir, `customer-conversations-${timestamp}.tar.gz.age`);
  const checksumPath = `${encryptedPath}.sha256`;
  const workDir = await mkdtemp(join(tmpdir(), "customer-conversations-backup-"));
  let completed = false;
  const databaseDump = join(workDir, "database.dump");
  const whatsappArchive = join(workDir, "whatsapp-volume.tar.gz");
  const plainArchive = join(workDir, "backup.tar.gz");
  const pgEnv = { ...env, ...parsePostgresConnectionString(databaseUrl) };

  try {
    await mkdir(outputDir, { recursive: true, mode: 0o700 });

    await run("pg_dump", [
      "--format=custom",
      "--no-owner",
      "--no-acl",
      ...SUPABASE_MANAGED_SCHEMAS.flatMap((schema) => ["--exclude-schema", schema]),
      "--file",
      databaseDump,
    ], { env: pgEnv });
    await run("pg_restore", ["--list", databaseDump], { env: pgEnv });

    const remoteTar = `tar -C ${shellQuote(whatsappDataDir)} -czf - .`;
    await run("railway", [
      "ssh",
      "--project", railwayProject,
      "--environment", railwayEnvironment,
      "--service", railwayService,
      "--",
      remoteTar,
    ], { env, stdoutFile: whatsappArchive });
    await run("tar", ["-tzf", whatsappArchive], { env });

    let storageManifest = { included: false, bucket: null, objects: 0, bytes: 0 };
    const archiveEntries = ["database.dump", "whatsapp-volume.tar.gz", "manifest.json"];

    if (includeStorage) {
      const serviceRoleKey = required(env, "SUPABASE_SERVICE_ROLE_KEY");
      const bucket = env.SUPABASE_STORAGE_BUCKET?.trim() || "whatsapp-media";
      const client = createSupabaseClient(supabaseUrl, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const storage = await exportStorageBucket(client.storage, bucket, join(workDir, "storage"));
      storageManifest = {
        included: true,
        bucket: {
          name: storage.bucket.name,
          public: storage.bucket.public,
          fileSizeLimit: storage.bucket.file_size_limit ?? null,
          allowedMimeTypes: storage.bucket.allowed_mime_types ?? null,
        },
        objects: storage.files.length,
        bytes: storage.totalBytes,
        files: storage.files,
      };
      archiveEntries.push("storage");
    }

    const manifest = {
      formatVersion: 1,
      createdAt: now.toISOString(),
      projectRef: new URL(supabaseUrl).hostname.split(".")[0],
      database: {
        format: "pg_dump custom",
        include: ["public", "private"],
        exclude: SUPABASE_MANAGED_SCHEMAS,
      },
      whatsappVolume: { service: railwayService, environment: railwayEnvironment, dataDir: whatsappDataDir },
      storage: storageManifest,
      restoreLimitations: [
        "Supabase Auth managed schema/users are not included.",
        "Storage bucket policies/configuration must be recreated separately.",
        "This archive has not been restored into a replacement production project.",
      ],
    };
    await writeFile(join(workDir, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600 });

    await run("tar", ["-czf", plainArchive, "-C", workDir, ...archiveEntries], { env });
    await run("tar", ["-tzf", plainArchive], { env });
    await run("age", ["-r", ageRecipient, "-o", encryptedPath, plainArchive], { env });

    if (verify) {
      const identity = required(env, "BACKUP_AGE_IDENTITY");
      const decrypted = join(workDir, "verified-backup.tar.gz");
      await run("age", ["-d", "-i", identity, "-o", decrypted, encryptedPath], { env });
      await run("tar", ["-tzf", decrypted], { env });
    }

    const checksum = await sha256File(encryptedPath);
    await writeFile(checksumPath, `${checksum}  ${basename(encryptedPath)}\n`, { mode: 0o600 });

    completed = true;
    return {
      archivePath: encryptedPath,
      checksumPath,
      sha256: checksum,
      storageIncluded: storageManifest.included,
      storageObjects: storageManifest.objects,
      storageBytes: storageManifest.bytes,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
    if (!completed) {
      await rm(encryptedPath, { force: true });
      await rm(checksumPath, { force: true });
    }
  }
}

async function main() {
  const result = await createProductionBackup();
  process.stdout.write(JSON.stringify({ status: "ok", ...result }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    const code = typeof error?.message === "string" && /^[a-z0-9_-]+$/.test(error.message)
      ? error.message
      : "backup_failed";
    process.stderr.write(`Backup not completed: ${code}\n`);
    process.exitCode = 1;
  });
}
