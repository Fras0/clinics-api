import { Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';

import { PasswordPolicyError } from './errors';

const SALT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 8;

@Injectable()
export class PasswordHashService {
  async hash(plaintext: string): Promise<string> {
    if (typeof plaintext !== 'string' || plaintext.length < MIN_PASSWORD_LENGTH) {
      throw new PasswordPolicyError();
    }
    return bcrypt.hash(plaintext, SALT_ROUNDS);
  }

  async verify(plaintext: string, hash: string): Promise<boolean> {
    try {
      return await bcrypt.compare(plaintext, hash);
    } catch {
      return false;
    }
  }
}
