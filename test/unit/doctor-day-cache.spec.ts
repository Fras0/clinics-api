import { CacheStoreUnavailableError } from '../../src/modules/redis/errors';
import type { CacheService } from '../../src/modules/redis/redis.service';
import { DoctorDayCache, type DoctorDayScope } from '../../src/modules/dashboards/doctor-day-cache';
import type { DoctorDayView } from '../../src/modules/dashboards/dashboard-day';

class MemoryCache {
  readonly values = new Map<string, { value: string; ttl?: number }>();
  readonly gets: string[] = [];
  readonly increments: string[] = [];
  fail = false;

  async get(key: string): Promise<string | null> {
    if (this.fail) {
      throw new CacheStoreUnavailableError('down');
    }
    this.gets.push(key);
    return this.values.get(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.fail) {
      throw new CacheStoreUnavailableError('down');
    }
    this.values.set(key, { value, ttl: ttlSeconds });
  }

  async del(key: string): Promise<void> {
    this.values.delete(key);
  }

  async incrementBy(key: string, delta = 1): Promise<number> {
    if (this.fail) {
      throw new CacheStoreUnavailableError('down');
    }
    this.increments.push(key);
    const current = Number(this.values.get(key)?.value ?? '0');
    const next = current + delta;
    const existing = this.values.get(key);
    this.values.set(key, {
      value: String(next),
      ...(existing?.ttl !== undefined ? { ttl: existing.ttl } : {}),
    });
    return next;
  }
}

function view(generatedAt: string, clinicName = 'Alpha'): DoctorDayView {
  return {
    clinics: [
      {
        clinicId: 'clinic-a',
        clinicName,
        timezone: 'UTC',
        date: '2026-06-02',
      },
    ],
    summary: {
      total: 0,
      remaining: 0,
      inProgress: 0,
      completed: 0,
      cancelled: 0,
      noShow: 0,
      distinctPatients: 0,
      distinctPatientsSeen: 0,
    },
    currentAppointment: null,
    additionalOpenAppointments: [],
    upcomingAppointments: [],
    missingRecords: [],
    stillOpenRecords: [],
    pastDeadlineCount: 0,
    generatedAt: new Date(generatedAt),
  };
}

describe('DoctorDayCache', () => {
  function harness(): { cache: MemoryCache; days: DoctorDayCache } {
    const cache = new MemoryCache();
    const days = new DoctorDayCache(cache as unknown as CacheService);
    return { cache, days };
  }

  it('reads a missing generation as 0 and returns null on a miss', async () => {
    const { cache, days } = harness();
    await expect(days.read('tenant-1', 'doctor-1', 'today')).resolves.toBeNull();
    expect(cache.gets).toContain('dash:doctor:tenant-1:doctor-1:gen');
    expect(cache.gets).toContain('dash:doctor:tenant-1:doctor-1:v:0:scope:today');
  });

  it('returns the stored view for today and for a named date at the current generation', async () => {
    const { cache, days } = harness();
    const today = view('2026-06-02T15:00:00.000Z', 'Today');
    const dated = view('2026-06-01T15:00:00.000Z', 'Dated');
    await days.write('tenant-1', 'doctor-1', 'today', today);
    await days.write('tenant-1', 'doctor-1', 'date:2026-06-01', dated);

    expect(cache.values.get('dash:doctor:tenant-1:doctor-1:v:0:scope:today')?.ttl).toBe(60);
    expect(cache.values.get('dash:doctor:tenant-1:doctor-1:v:0:scope:date:2026-06-01')?.ttl).toBe(
      60,
    );
    const todayStored =
      cache.values.get('dash:doctor:tenant-1:doctor-1:v:0:scope:today')?.value ?? '';
    expect(todayStored).toContain('2026-06-02T15:00:00.000Z');

    await expect(days.read('tenant-1', 'doctor-1', 'today')).resolves.toEqual(today);
    await expect(days.read('tenant-1', 'doctor-1', 'date:2026-06-01')).resolves.toEqual(dated);
  });

  it('bumps the generation counter and leaves older copies in place', async () => {
    const { cache, days } = harness();
    const first = view('2026-06-02T15:00:00.000Z');
    await days.write('tenant-1', 'doctor-1', 'today', first);
    await days.bump('tenant-1', 'doctor-1');

    expect(cache.increments).toEqual(['dash:doctor:tenant-1:doctor-1:gen']);
    expect(cache.values.get('dash:doctor:tenant-1:doctor-1:v:0:scope:today')?.value).toContain(
      '2026-06-02T15:00:00.000Z',
    );
    expect(cache.values.get('dash:doctor:tenant-1:doctor-1:gen')?.ttl).toBeUndefined();
    await expect(days.read('tenant-1', 'doctor-1', 'today')).resolves.toBeNull();

    const second = view('2026-06-02T15:01:00.000Z');
    await days.write('tenant-1', 'doctor-1', 'today', second);
    expect(cache.values.get('dash:doctor:tenant-1:doctor-1:v:1:scope:today')?.ttl).toBe(60);
    await expect(days.read('tenant-1', 'doctor-1', 'today')).resolves.toEqual(second);
  });

  it('fails open when the store is unavailable', async () => {
    const { cache, days } = harness();
    cache.fail = true;
    await expect(days.read('tenant-1', 'doctor-1', 'today')).resolves.toBeNull();
    await expect(
      days.write('tenant-1', 'doctor-1', 'today', view('2026-06-02T15:00:00.000Z')),
    ).resolves.toBeUndefined();
    await expect(days.bump('tenant-1', 'doctor-1')).resolves.toBeUndefined();
  });

  it('never shares a copy across doctors or scopes', async () => {
    const { cache, days } = harness();
    const scopes: DoctorDayScope[] = ['today', 'date:2026-06-02'];
    for (const doctorId of ['doctor-1', 'doctor-2']) {
      for (const scope of scopes) {
        await days.write(
          'tenant-1',
          doctorId,
          scope,
          view(`2026-06-02T15:00:00.000Z`, `${doctorId}:${scope}`),
        );
      }
    }
    const keys = [...cache.values.keys()].filter((key) => key.includes(':scope:'));
    expect(new Set(keys).size).toBe(4);
    await expect(days.read('tenant-1', 'doctor-1', 'today')).resolves.toMatchObject({
      clinics: [expect.objectContaining({ clinicName: 'doctor-1:today' })],
    });
    await expect(days.read('tenant-1', 'doctor-2', 'date:2026-06-02')).resolves.toMatchObject({
      clinics: [expect.objectContaining({ clinicName: 'doctor-2:date:2026-06-02' })],
    });
  });

  it('isolates cached views and generation bumps across tenants', async () => {
    const { cache, days } = harness();
    const viewA = view('2026-06-02T15:00:00.000Z', 'Tenant A Clinic');
    const viewB = view('2026-06-02T15:00:00.000Z', 'Tenant B Clinic');

    await days.write('tenant-a', 'doctor-1', 'today', viewA);
    await days.write('tenant-b', 'doctor-1', 'today', viewB);

    expect(cache.values.has('dash:doctor:tenant-a:doctor-1:v:0:scope:today')).toBe(true);
    expect(cache.values.has('dash:doctor:tenant-b:doctor-1:v:0:scope:today')).toBe(true);

    await expect(days.read('tenant-a', 'doctor-1', 'today')).resolves.toEqual(viewA);
    await expect(days.read('tenant-b', 'doctor-1', 'today')).resolves.toEqual(viewB);

    await days.bump('tenant-a', 'doctor-1');
    await expect(days.read('tenant-a', 'doctor-1', 'today')).resolves.toBeNull();
    await expect(days.read('tenant-b', 'doctor-1', 'today')).resolves.toEqual(viewB);
  });
});
