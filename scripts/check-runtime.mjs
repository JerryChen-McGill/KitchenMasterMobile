import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// Render actual React components; bundling alone cannot detect missing JSX names.
const projectDir = fileURLToPath(new URL('../', import.meta.url));
const scratchDir = mkdtempSync(join(tmpdir(), 'kitchen-runtime-'));
try {
  const output = join(scratchDir, 'render.cjs');
  await build({
    absWorkingDir: projectDir,
    entryPoints: ['scripts/runtime-cases.tsx'],
    outfile: output,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'warning',
  });
  const result = spawnSync(process.execPath, [output], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status || 1;
} finally {
  rmSync(scratchDir, { recursive: true, force: true });
}
