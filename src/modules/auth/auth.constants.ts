/**
 * Constant bcrypt hash (cost 12) compared against whenever the submitted email
 * does not match an account — equalizes the work done for unknown-email and
 * wrong-password sign-ins so response timing cannot reveal account existence
 * (FR-007 / research D4). The plaintext is irrelevant and never matches.
 */
export const DUMMY_BCRYPT_HASH = '$2b$12$/IDyRT5HgQ4jYNbmNcOZ0OWDZOE/Egbq7FAtbGaNdMiUdABElJhW.';
