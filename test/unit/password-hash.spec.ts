import { PasswordPolicyError } from '../../src/modules/users/errors';
import { PasswordHashService } from '../../src/modules/users/password-hash.service';

describe('password hashing (unit)', () => {
  let service: PasswordHashService;

  beforeEach(() => {
    service = new PasswordHashService();
  });

  it('never returns the plaintext and produces a bcrypt cost-12 hash', async () => {
    const plaintext = 'Irreversible1!';
    const hash = await service.hash(plaintext);
    expect(hash).not.toEqual(plaintext);
    expect(hash).toMatch(/^\$2[aby]\$12\$/);
  });

  it('salts per call: identical plaintexts yield different hashes', async () => {
    const plaintext = 'SameInput1!!';
    const first = await service.hash(plaintext);
    const second = await service.hash(plaintext);
    expect(first).not.toEqual(second);
  });

  it('verifies the correct password and rejects incorrect ones', async () => {
    const hash = await service.hash('CorrectHorse1!');
    await expect(service.verify('CorrectHorse1!', hash)).resolves.toBe(true);
    await expect(service.verify('incorrect-horse', hash)).resolves.toBe(false);
  });

  it('returns false instead of throwing for malformed or foreign hashes', async () => {
    await expect(service.verify('whatever1!', '')).resolves.toBe(false);
    await expect(service.verify('whatever1!', 'not-a-hash')).resolves.toBe(false);
    await expect(service.verify('whatever1!', '$2a$10$short')).resolves.toBe(false);
  });

  it('throws PasswordPolicyError for plaintexts shorter than 8 characters', async () => {
    await expect(service.hash('short')).rejects.toThrow(PasswordPolicyError);
  });
});
