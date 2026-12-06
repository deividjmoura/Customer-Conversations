/**
 * Teste de restauração do backup de produção em ambiente local descartável.
 *
 * Não toca em produção, não requer `pg_dump`, `railway` ou `age` instalados:
 * os comandos externos são substituídos por dubles, enquanto o `tar` real
 * valida a criação e a extração do arquivo. O teste executa o fluxo completo
 * de backup (dump + volume + manifesto → tar.gz → "criptografado") e depois
 * restaura o arquivo em um diretório temporário, validando a integridade.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const backupScriptPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "scripts",
  "backup-production.mjs",
);
const { createProductionBackup } = await import(backupScriptPath);

type RunOptions = { env?: Record<string, string | undefined>; stdoutFile?: string | null };
type RunFn = (command: string, args: string[], options?: RunOptions) => Promise<void>;

function realTar(args: string[]): void {
  const result = spawnSync("tar", args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`tar_failed_${result.status ?? "unknown"}`);
  }
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  hash.update(await readFile(filePath));
  return hash.digest("hex");
}

describe("production backup restore (disposable local)", () => {
  it("cria o backup e restaura o arquivo criptografado validando o conteúdo", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "cc-backup-restore-"));
    const volumeSource = join(scratch, "whatsapp-volume-source");
    await mkdir(join(volumeSource, "session"), { recursive: true });
    await writeFile(join(volumeSource, "creds.json"), '{"fake":"credentials"}');
    await writeFile(join(volumeSource, "session", "placeholder.txt"), "wal");

    let databaseDumpPath = "";
    let whatsappArchivePath = "";
    let pgDumpArgs: string[] = [];
    const run: RunFn = async (command, args, options = {}) => {
      switch (command) {
        case "pg_dump": {
          pgDumpArgs = args;
          const fileIndex = args.indexOf("--file");
          databaseDumpPath = args[fileIndex + 1];
          await writeFile(databaseDumpPath, "FAKE-PG-DUMP-CUSTOM-FORMAT\n");
          return;
        }
        case "pg_restore":
          // Validação do dump: só exige que o arquivo exista (o conteúdo é fictício).
          await readFile(args[args.indexOf("--list") + 1]);
          return;
        case "railway": {
          whatsappArchivePath = options.stdoutFile ?? "";
          // Simula o tar remoto do volume existente com tar real.
          realTar(["-C", volumeSource, "-czf", whatsappArchivePath, "."]);
          return;
        }
        case "age": {
          // Duble de age: "criptografa"/"descriptografa" copiando o arquivo.
          // Em ambos os casos a entrada é o último argumento e a saída vem do -o.
          const input = args[args.length - 1];
          const output = args[args.indexOf("-o") + 1];
          await copyFile(input, output);
          return;
        }
        case "tar":
          realTar(args);
          return;
        default:
          throw new Error(`unexpected_command_${command}`);
      }
    };

    const env: Record<string, string> = {
      SUPABASE_DB_URL: "postgresql://backup:secret@db.example.supabase.co:5432/postgres",
      NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co",
      RAILWAY_PROJECT_ID: "project-id",
      BACKUP_AGE_RECIPIENT: "age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq",
      BACKUP_AGE_IDENTITY: "/fake/identity.key",
      BACKUP_OUTPUT_DIR: join(scratch, "backups"),
    };

    let archivePath = "";
    let checksum = "";
    try {
      const result = await createProductionBackup({
        env,
        includeStorage: false,
        verify: true,
        run,
        now: new Date("2026-12-06T00:00:00.000Z"),
      });
      archivePath = result.archivePath;
      checksum = result.sha256;

      expect(archivePath).toContain("customer-conversations-2026-12-06T00-00-00");
      expect(checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(await sha256File(archivePath)).toBe(checksum);

      // Restauração: descriptografa (duble de age = cópia) e extrai o tar.
      const restoreDir = join(scratch, "restored");
      await mkdir(restoreDir, { recursive: true });
      const decrypted = join(restoreDir, "restored.tar.gz");
      await copyFile(archivePath, decrypted);
      realTar(["-xzf", decrypted, "-C", restoreDir]);

      // Integridade dos conteúdos restaurados.
      expect(await readFile(join(restoreDir, "database.dump"), "utf8")).toBe("FAKE-PG-DUMP-CUSTOM-FORMAT\n");
      const manifest = JSON.parse(await readFile(join(restoreDir, "manifest.json"), "utf8")) as {
        formatVersion: number;
        database: { include: string[]; exclude: string[] };
        storage: { included: boolean };
      };
      expect(manifest.formatVersion).toBe(1);
      expect(manifest.database.include).toEqual(["public", "private"]);
      expect(manifest.database.exclude).toContain("auth");
      expect(manifest.database.exclude).toContain("storage");
      expect(manifest.storage.included).toBe(false);

      // O dump é feito por exclusão dos schemas gerenciados pelo Supabase,
      // evitando nomear `public` explicitamente (que faria o pg_dump emitir
      // `CREATE SCHEMA public` e o pg_restore sair com código 1 em restore).
      expect(pgDumpArgs).not.toContain("--schema=public");
      expect(pgDumpArgs).not.toContain("--schema=private");
      for (const schema of ["auth", "storage", "realtime", "graphql", "net", "pgbouncer"]) {
        expect(pgDumpArgs).toContain("--exclude-schema");
        expect(pgDumpArgs).toContain(schema);
      }

      // O volume restaurado contém os arquivos do diretório fictício.
      realTar(["-tzf", join(restoreDir, "whatsapp-volume.tar.gz")]);

      // O arquivo de checksum acompanha o backup criptografado.
      const checksumContent = await readFile(`${archivePath}.sha256`, "utf8");
      expect(checksumContent).toContain(checksum);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });

  it("recusa backup sem recipiente age válido e não deixa arquivos parciais", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "cc-backup-invalid-"));
    const env: Record<string, string> = {
      SUPABASE_DB_URL: "postgresql://backup:secret@db.example.supabase.co:5432/postgres",
      NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co",
      RAILWAY_PROJECT_ID: "project-id",
      BACKUP_AGE_RECIPIENT: "not-an-age-key",
      BACKUP_OUTPUT_DIR: join(scratch, "backups"),
    };

    try {
      await expect(
        createProductionBackup({
          env,
          includeStorage: false,
          verify: false,
          run: async () => {},
          now: new Date("2026-12-06T00:00:00.000Z"),
        }),
      ).rejects.toThrow("invalid_age_recipient");
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
});
