import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import { PasswordHashService } from '../src/modules/users/password-hash.service';
import { UsersService } from '../src/modules/users/users.service';

export interface SeedConfig {
  nodeEnv: string;
  adminEmail: string;
  adminPassword: string;
  testAccountsPassword?: string;
}

export interface SeedResult {
  created: number;
  existing: number;
  lines: string[];
}

export class SeedConfigurationError extends Error {}

const DEFAULT_TEST_ACCOUNTS_PASSWORD = 'SeedTest#2026!';
const TEST_ACCOUNTS: ReadonlyArray<{ email: string; role: 'DOCTOR' | 'RECEPTIONIST' | 'PATIENT' }> =
  [
    { email: 'doctor@clinics.local', role: 'DOCTOR' },
    { email: 'receptionist@clinics.local', role: 'RECEPTIONIST' },
    { email: 'patient@clinics.local', role: 'PATIENT' },
  ];

function assertValidConfig(config: SeedConfig): void {
  const problems: string[] = [];
  if (!config.adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.adminEmail)) {
    problems.push('SEED_ADMIN_EMAIL must be a valid email address');
  }
  if (!config.adminPassword || config.adminPassword.length < 8) {
    problems.push('SEED_ADMIN_PASSWORD must be at least 8 characters long');
  }
  if (problems.length > 0) {
    throw new SeedConfigurationError(
      `Seed configuration is invalid — fix the environment and re-run:\n  - ${problems.join('\n  - ')}`,
    );
  }
}

export async function runSeed(config: SeedConfig, client: PrismaClient): Promise<SeedResult> {
  assertValidConfig(config);

  const users = new UsersService(client, new PasswordHashService());
  const adminEmail = config.adminEmail.trim().toLowerCase();
  const testPassword = config.testAccountsPassword ?? DEFAULT_TEST_ACCOUNTS_PASSWORD;

  const accounts: Array<{
    email: string;
    role: 'ADMIN' | 'DOCTOR' | 'RECEPTIONIST' | 'PATIENT';
    password: string;
    profile?: { fullName: string; phone?: string; specialty?: string };
  }> = [
    {
      email: adminEmail,
      role: 'ADMIN',
      password: config.adminPassword,
    },
  ];

  if (config.nodeEnv !== 'production') {
    for (const account of TEST_ACCOUNTS) {
      accounts.push({
        ...account,
        password: testPassword,
        profile:
          account.role === 'DOCTOR'
            ? { fullName: 'Seed Doctor', specialty: 'Physiotherapy' }
            : account.role === 'PATIENT'
              ? { fullName: 'Seed Patient', phone: '+10000000000' }
              : { fullName: 'Seed Receptionist' },
      });
    }
  }

  return client.$transaction(async (tx) => {
    const lines: string[] = [];
    let created = 0;
    let existing = 0;

    for (const account of accounts) {
      const found = await tx.user.findUnique({ where: { email: account.email } });
      if (found) {
        existing += 1;
        lines.push(`${account.email} ${account.role} exists`);
        continue;
      }
      await users.provisionAccount(
        {
          email: account.email,
          password: account.password,
          role: account.role,
          ...(account.profile ? { profile: account.profile } : {}),
        },
        tx,
      );
      created += 1;
      lines.push(`${account.email} ${account.role} created`);
    }

    if (config.nodeEnv !== 'production') {
      const doctor = await tx.user.findUnique({
        where: { email: 'doctor@clinics.local' },
      });
      if (doctor) {
        let clinic = await tx.clinic.findUnique({ where: { name: 'Seed Maadi Physio Center' } });
        if (!clinic) {
          clinic = await tx.clinic.create({
            data: {
              name: 'Seed Maadi Physio Center',
              addressLine: '12 Nile St, Maadi',
              phone: '+201000000001',
              timezone: 'Africa/Cairo',
            },
          });
          created += 1;
          lines.push(`clinic ${clinic.name} created`);
        } else {
          existing += 1;
          lines.push(`clinic ${clinic.name} exists`);
        }

        const existingWindow = await tx.doctorWorkingWindow.findFirst({
          where: {
            doctorId: doctor.id,
            clinicId: clinic.id,
            weekday: 'MONDAY',
            startMinute: 540,
          },
        });
        if (!existingWindow) {
          await tx.doctorWorkingWindow.create({
            data: {
              doctorId: doctor.id,
              clinicId: clinic.id,
              weekday: 'MONDAY',
              startMinute: 540,
              endMinute: 780,
              slotMinutes: 30,
            },
          });
          created += 1;
          lines.push('doctor Monday window 09:00–13:00 created');
        } else {
          existing += 1;
          lines.push('doctor Monday window exists');
        }
      }
    }

    return { created, existing, lines };
  });
}

async function main(): Promise<void> {
  await import('dotenv/config');
  const nodeEnv = process.env['NODE_ENV'] ?? 'development';
  const databaseUrl = process.env['DATABASE_URL'];
  if (!databaseUrl) {
    console.error('DATABASE_URL is not set — cannot run the seeder.');
    process.exitCode = 2;
    return;
  }

  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  try {
    const result = await runSeed(
      {
        nodeEnv,
        adminEmail: process.env['SEED_ADMIN_EMAIL'] ?? '',
        adminPassword: process.env['SEED_ADMIN_PASSWORD'] ?? '',
        testAccountsPassword: process.env['SEED_TEST_ACCOUNTS_PASSWORD'],
      },
      client,
    );
    for (const line of result.lines) {
      console.log(line);
    }
    console.log(`Seed complete: ${result.created} created, ${result.existing} existing`);
  } catch (error) {
    if (error instanceof SeedConfigurationError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    console.error(
      'Database failure while seeding — the transaction was rolled back:',
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 2;
    return;
  } finally {
    await client.$disconnect();
  }
}

if (process.argv[1] && /prisma[\\/]seed\.(ts|js)$/.test(process.argv[1])) {
  void main();
}
