import { execFile } from 'node:child_process';
import { connect } from 'node:net';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PROJECT = 'clinics009smoke';
const COMPOSE_FILE = 'docker-compose.prod.yml';
const API_PORT = 3309;
const RUSTFS_PORT = 19090;
const API_BASE = `http://127.0.0.1:${API_PORT}`;
const ADMIN_EMAIL = 'prod-admin@clinics.local';
const ADMIN_PASSWORD = 'ProdAdmin#2026!';

const COMPOSE_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  COMPOSE_PROJECT_NAME: PROJECT,
  NODE_ENV: 'production',
  PORT: String(API_PORT),
  POSTGRES_USER: 'clinics',
  POSTGRES_PASSWORD: 'clinics-prod-pass',
  POSTGRES_DB: 'clinics',
  DATABASE_URL: 'postgresql://clinics:clinics-prod-pass@postgres:5432/clinics',
  REDIS_URL: 'redis://:prod-redis-password@redis:6379',
  REDIS_PASSWORD: 'prod-redis-password',
  AUTH_JWT_SECRET: 'production-smoke-access-secret-0123456789',
  AUTH_JWT_RENEWAL_SECRET: 'production-smoke-renewal-secret-0123456789',
  STORAGE_ENDPOINT: 'http://rustfs:9000',
  STORAGE_PUBLIC_ENDPOINT: `http://127.0.0.1:${RUSTFS_PORT}`,
  STORAGE_ACCESS_KEY: 'prod-storage-access',
  STORAGE_SECRET_KEY: 'prod-storage-secret',
  STORAGE_BUCKET: 'clinics',
  STORAGE_REGION: 'us-east-1',
  STORAGE_FORCE_PATH_STYLE: 'true',
  STORAGE_CORS_ORIGINS: `http://127.0.0.1:${API_PORT}`,
  RUSTFS_HOST_PORT: String(RUSTFS_PORT),
  API_HOST_PORT: String(API_PORT),
};

async function dockerAvailable(): Promise<boolean> {
  try {
    await execFileAsync('docker', ['compose', 'version'], { windowsHide: true });
    await execFileAsync('docker', ['info'], { windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

async function compose(args: string[], env: NodeJS.ProcessEnv = COMPOSE_ENV): Promise<string> {
  const { stdout, stderr } = await execFileAsync(
    'docker',
    ['compose', '-p', PROJECT, '-f', COMPOSE_FILE, ...args],
    { env, windowsHide: true, maxBuffer: 20 * 1024 * 1024 },
  );
  return `${stdout}${stderr}`;
}

async function waitForHealth(timeoutMs = 180_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${API_BASE}/health`);
      if (response.ok) {
        return;
      }
    } catch {
      // API is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`GET /health did not become ready within ${timeoutMs} ms`);
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function json(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${API_BASE}${path}`, init);
  const body = (await response.json()) as Record<string, unknown>;
  return { status: response.status, body };
}

describe('production Compose package (e2e)', () => {
  jest.setTimeout(600_000);

  let skipped = false;

  beforeAll(async () => {
    if (!(await dockerAvailable())) {
      skipped = true;
      console.warn('Skipping production Compose smoke: Docker Compose is unavailable');
      return;
    }
    await compose(['down', '-v', '--remove-orphans']).catch(() => undefined);
  });

  afterAll(async () => {
    if (skipped) {
      return;
    }
    await compose(['down', '-v', '--remove-orphans']).catch(() => undefined);
  });

  it('builds, migrates explicitly, serves the catalog, hides the console, and survives restart', async () => {
    if (skipped) {
      return;
    }

    await compose(['up', '-d', '--build']);
    await waitForHealth();

    const logsBeforeMigrate = await compose(['logs', 'api']);
    expect(logsBeforeMigrate.toLowerCase()).not.toMatch(/migrate deploy|db:seed|prisma migrate/);

    const registerBefore = await fetch(`${API_BASE}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantSlug: 'default',
        email: 'before-migrate@example.com',
        password: 'patient-pass-1',
        fullName: 'Before Migrate',
        phone: '+201000000000',
      }),
    });
    expect(registerBefore.status).toBeGreaterThanOrEqual(500);

    await compose(['exec', '-T', 'api', 'npx', 'prisma', 'migrate', 'deploy']);
    await waitForHealth();

    const health = await json('/health');
    expect(health.status).toBe(200);
    expect(health.body['status']).toBe('healthy');

    const docs = await fetch(`${API_BASE}/api/docs`);
    expect(docs.status).toBe(200);
    expect(await docs.text()).toMatch(/swagger/i);

    const rustfsId = (await compose(['ps', '-q', 'rustfs'])).trim();
    const rustfsPorts = await execFileAsync('docker', ['port', rustfsId], { windowsHide: true });
    expect(`${rustfsPorts.stdout}${rustfsPorts.stderr}`).toMatch(/9000/);
    expect(`${rustfsPorts.stdout}${rustfsPorts.stderr}`).not.toMatch(/9001/);
    expect(await portOpen(RUSTFS_PORT)).toBe(true);

    await compose([
      'exec',
      '-T',
      'api',
      'node',
      '-e',
      `
        const { PrismaClient } = require('@prisma/client');
        const { PrismaPg } = require('@prisma/adapter-pg');
        const bcrypt = require('bcryptjs');
        (async () => {
          const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
          const passwordHash = await bcrypt.hash(${JSON.stringify(ADMIN_PASSWORD)}, 12);
          await client.user.create({ data: { tenantId: '00000000-0000-4000-8000-000000000001', email: ${JSON.stringify(ADMIN_EMAIL)}, passwordHash, role: 'ADMIN' } });
          await client.$disconnect();
        })().catch((error) => { console.error(error); process.exit(1); });
      `,
    ]);

    const adminLogin = await json('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tenantSlug: 'default', email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = (adminLogin.body['tokens'] as { accessToken: string }).accessToken;

    const clinic = await json('/api/v1/clinics', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Prod Smoke Clinic',
        addressLine: '12 Nile Street',
        phone: '+201111111111',
        timezone: 'Africa/Cairo',
      }),
    });
    expect(clinic.status).toBe(201);
    const clinicId = clinic.body['id'] as string;

    const patient = await json('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantSlug: 'default',
        email: 'prod-patient@example.com',
        password: 'patient-pass-1',
        fullName: 'Prod Patient',
        phone: '+201222222222',
      }),
    });
    expect(patient.status).toBe(201);
    const patientId = (patient.body['user'] as { id: string }).id;

    const bytes = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);
    const permission = await json('/api/v1/storage/upload-permissions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        patientId,
        category: 'RADIOLOGY',
        mimeType: 'image/jpeg',
        sizeBytes: bytes.length,
        displayName: 'smoke.jpg',
      }),
    });
    expect(permission.status).toBe(201);
    const uploadUrl = String(permission.body['uploadUrl']);
    expect(uploadUrl).toContain(`127.0.0.1:${RUSTFS_PORT}`);
    const put = await fetch(uploadUrl, {
      method: 'PUT',
      headers: permission.body['headers'] as Record<string, string>,
      body: bytes,
    });
    expect(put.ok).toBe(true);

    const confirmed = await json('/api/v1/storage/files/confirm', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ storageKey: permission.body['storageKey'] }),
    });
    expect(confirmed.status).toBe(200);

    const attached = await json('/api/v1/radiology-records', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        patientId,
        storageKey: permission.body['storageKey'],
        scanType: 'XRAY',
        bodyPart: 'Knee',
        displayName: 'smoke.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: bytes.length,
      }),
    });
    expect(attached.status).toBe(201);

    const listed = await json(`/api/v1/patients/${patientId}/radiology-records`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(listed.status).toBe(200);
    const items = listed.body['items'] as Array<{ download: { url: string } }>;
    const downloadUrl = items[0]?.download.url ?? '';
    const downloaded = await fetch(downloadUrl);
    expect(downloaded.status).toBe(200);
    expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(bytes);

    await compose(['restart']);
    await waitForHealth();

    const clinicAfter = await json(`/api/v1/clinics/${clinicId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(clinicAfter.status).toBe(200);
    expect(clinicAfter.body['name']).toBe('Prod Smoke Clinic');

    const listedAfter = await json(`/api/v1/patients/${patientId}/radiology-records`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const itemsAfter = listedAfter.body['items'] as Array<{ download: { url: string } }>;
    const downloadedAfter = await fetch(itemsAfter[0]?.download.url ?? '');
    expect(Buffer.from(await downloadedAfter.arrayBuffer())).toEqual(bytes);

    await expect(
      compose(['run', '--rm', '--no-deps', 'api'], {
        ...COMPOSE_ENV,
        STORAGE_ACCESS_KEY: 'rustfsadmin',
        STORAGE_SECRET_KEY: 'rustfsadmin',
      }),
    ).rejects.toThrow();
  });
});
