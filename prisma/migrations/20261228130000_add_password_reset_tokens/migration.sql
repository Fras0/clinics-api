-- AlterTable User: add mustChangePassword and all-role personal display fields
ALTER TABLE "User"
  ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "firstName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "lastName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "fullName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "phone" TEXT;

-- Backfill User display details from DoctorProfile
UPDATE "User" u
SET
  "fullName" = TRIM(dp."fullName"),
  "firstName" = split_part(TRIM(dp."fullName"), ' ', 1),
  "lastName" = CASE
    WHEN strpos(TRIM(dp."fullName"), ' ') > 0
      THEN LTRIM(substr(TRIM(dp."fullName"), strpos(TRIM(dp."fullName"), ' ') + 1))
    ELSE ''
  END
FROM "DoctorProfile" dp
WHERE dp."userId" = u."id" AND u."fullName" = '';

-- Backfill User display details from PatientProfile
UPDATE "User" u
SET
  "fullName" = TRIM(pp."fullName"),
  "firstName" = split_part(TRIM(pp."fullName"), ' ', 1),
  "lastName" = CASE
    WHEN strpos(TRIM(pp."fullName"), ' ') > 0
      THEN LTRIM(substr(TRIM(pp."fullName"), strpos(TRIM(pp."fullName"), ' ') + 1))
    ELSE ''
  END,
  "phone" = COALESCE(u."phone", pp."phone")
FROM "PatientProfile" pp
WHERE pp."userId" = u."id" AND u."fullName" = '';

-- Backfill remaining users (ADMIN, RECEPTIONIST, SUPER_ADMIN) from email local-part
UPDATE "User"
SET
  "firstName" = split_part("email", '@', 1),
  "fullName" = split_part("email", '@', 1)
WHERE "fullName" = '';

-- CreateTable PasswordResetToken
CREATE TABLE "PasswordResetToken" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "tokenDigest" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PasswordResetToken_tokenDigest_key" ON "PasswordResetToken"("tokenDigest");
CREATE INDEX "PasswordResetToken_userId_idx" ON "PasswordResetToken"("userId");
CREATE INDEX "PasswordResetToken_expiresAt_idx" ON "PasswordResetToken"("expiresAt");

ALTER TABLE "PasswordResetToken"
  ADD CONSTRAINT "PasswordResetToken_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
