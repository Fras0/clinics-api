import { Module } from '@nestjs/common';

import { OBJECT_STORAGE } from './object-storage';
import { RustfsObjectStorage } from './rustfs-object-storage';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';

@Module({
  controllers: [StorageController],
  providers: [
    StorageService,
    RustfsObjectStorage,
    { provide: OBJECT_STORAGE, useExisting: RustfsObjectStorage },
  ],
  exports: [StorageService],
})
export class StorageModule {}
