import { build } from "esbuild";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const rootDir = process.cwd();
const cacheParent = path.join(rootDir, "node_modules", ".cache");
await mkdir(cacheParent, { recursive: true });
const tempDir = await mkdtemp(path.join(cacheParent, "cc-bench-"));
const outFile = path.join(tempDir, "bench-bundle.cjs");

const shimPlugin = {
  name: "bench-shims",
  setup(buildCtx) {
    buildCtx.onResolve({ filter: /^next\/headers$/ }, () => ({
      path: "next-headers-shim",
      namespace: "shim",
    }));
    buildCtx.onLoad({ filter: /^next-headers-shim$/, namespace: "shim" }, () => ({
      contents: `
        export async function cookies() {
          return {
            get() { return undefined; },
            getAll() { return [{ name: "sb-bench-auth-token", value: "simulated-jwt" }]; },
            set() {},
          };
        }
      `,
      loader: "ts",
      resolveDir: rootDir,
    }));

    buildCtx.onResolve({ filter: /^@\/lib\/supabase\/server$/ }, () => ({
      path: "supabase-server-shim",
      namespace: "shim",
    }));
    buildCtx.onLoad({ filter: /^supabase-server-shim$/, namespace: "shim" }, () => ({
      contents: `
        import { getActiveSimulatedClient } from ${JSON.stringify(path.join(rootDir, "scripts/benchmark-dashboard-harness.tsx"))};
        export async function createClient() {
          return getActiveSimulatedClient();
        }
      `,
      loader: "ts",
      resolveDir: rootDir,
    }));

    buildCtx.onResolve({ filter: /^@\/lib\/supabase\/middleware$/ }, () => ({
      path: "supabase-mw-shim",
      namespace: "shim",
    }));
    buildCtx.onLoad({ filter: /^supabase-mw-shim$/, namespace: "shim" }, () => ({
      contents: `
        import { NextResponse } from "next/server";
        import { getActiveSimulatedClient } from ${JSON.stringify(path.join(rootDir, "scripts/benchmark-dashboard-harness.tsx"))};
        export async function updateSession(request) {
          const supabase = getActiveSimulatedClient();
          if (!supabase) return { response: NextResponse.next({ request }), supabase: null, user: null };
          const { data: { user } } = await supabase.auth.getUser();
          return { response: NextResponse.next({ request }), supabase, user };
        }
      `,
      loader: "ts",
      resolveDir: rootDir,
    }));

    buildCtx.onResolve({ filter: /^@\// }, async (args) => {
      const targetBase = path.join(rootDir, "src", args.path.slice(2));
      return buildCtx.resolve(targetBase, {
        kind: args.kind,
        resolveDir: rootDir,
      });
    });
  },
};

try {
  await build({
    entryPoints: [path.join(rootDir, "scripts/benchmark-dashboard-harness.tsx")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    jsx: "automatic",
    outfile: outFile,
    resolveExtensions: [".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"],
    external: ["react", "react-dom", "react-dom/server"],
    plugins: [shimPlugin],
    logLevel: "warning",
  });

  // Ensure Next server internals resolve cleanly under ESM
  const runnerFile = path.join(tempDir, "run.mjs");
  await writeFile(
    runnerFile,
    `
      import { runBenchmarks } from ${JSON.stringify(pathToFileURL(outFile).href)};
      const report = await runBenchmarks();
      console.log(JSON.stringify(report, null, 2));
    `,
    "utf8",
  );

  const mod = await import(pathToFileURL(runnerFile).href);
  void mod;
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
