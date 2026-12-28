import type { Role } from '@prisma/client';

import { TherapyCategoriesService } from '../../src/modules/therapy-categories/therapy-categories.service';
import { TreatmentPackagesService } from '../../src/modules/treatment-packages/treatment-packages.service';

const adminAuth = {
  userId: '11111111-1111-4111-8111-111111111111',
  role: 'ADMIN' as Role,
  tenantId: '99999999-9999-4999-8999-999999999999',
  sessionId: '22222222-2222-4222-8222-222222222222',
  jti: '33333333-3333-4333-8333-333333333333',
  exp: 9_999_999_999,
};

describe('Catalog soft-deactivate vs hard-delete (unit)', () => {
  it('TherapyCategoriesService hard-deletes when unreferenced and soft-deactivates when referenced', async () => {
    const db = {
      therapyCategory: {
        findFirst: jest.fn().mockResolvedValue({ id: 'cat-1' }),
        delete: jest.fn().mockResolvedValue({ id: 'cat-1' }),
        update: jest.fn().mockResolvedValue({ id: 'cat-1', isActive: false }),
      },
    };
    const service = new TherapyCategoriesService(db as never);

    // Unreferenced -> hard delete
    const deleted = await service.remove(adminAuth, 'cat-1');
    expect(deleted).toEqual({ id: 'cat-1', action: 'deleted' });
    expect(db.therapyCategory.delete).toHaveBeenCalledWith({ where: { id: 'cat-1' } });
    expect(db.therapyCategory.update).not.toHaveBeenCalled();

    // Referenced -> soft deactivate
    jest.spyOn(service, 'countReferences').mockResolvedValueOnce(3);
    const deactivated = await service.remove(adminAuth, 'cat-1');
    expect(deactivated).toEqual({ id: 'cat-1', action: 'deactivated' });
    expect(db.therapyCategory.update).toHaveBeenCalledWith({
      where: { id: 'cat-1' },
      data: { isActive: false },
    });
  });

  it('TreatmentPackagesService hard-deletes when unreferenced and soft-deactivates when referenced', async () => {
    const db = {
      treatmentPackage: {
        findFirst: jest.fn().mockResolvedValue({ id: 'pkg-1' }),
        delete: jest.fn().mockResolvedValue({ id: 'pkg-1' }),
        update: jest.fn().mockResolvedValue({ id: 'pkg-1', isActive: false }),
      },
    };
    const service = new TreatmentPackagesService(db as never);

    // Unreferenced -> hard delete
    const deleted = await service.remove(adminAuth, 'pkg-1');
    expect(deleted).toEqual({ id: 'pkg-1', action: 'deleted' });
    expect(db.treatmentPackage.delete).toHaveBeenCalledWith({ where: { id: 'pkg-1' } });

    // Referenced -> soft deactivate
    jest.spyOn(service, 'countReferences').mockResolvedValueOnce(2);
    const deactivated = await service.remove(adminAuth, 'pkg-1');
    expect(deactivated).toEqual({ id: 'pkg-1', action: 'deactivated' });
    expect(db.treatmentPackage.update).toHaveBeenCalledWith({
      where: { id: 'pkg-1' },
      data: { isActive: false },
    });
  });
});
