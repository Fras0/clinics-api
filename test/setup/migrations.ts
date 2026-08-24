import { execFile } from 'node:child_process';
import { join } from 'node:path';

const PRISMA_CLI = join('node_modules', 'prisma', 'build', 'index.js');

export function applyMigrations(databaseUrl: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [PRISMA_CLI, 'migrate', 'deploy'],
      {
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: databaseUrl },
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            code: typeof err.code === 'number' ? err.code : 1,
            output: `${stdout}${stderr}`,
          });
        } else {
          resolve({ code: 0, output: stdout });
        }
      },
    );
  });
}
