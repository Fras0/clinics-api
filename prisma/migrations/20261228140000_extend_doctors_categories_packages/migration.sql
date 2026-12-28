-- CreateEnum
CREATE TYPE "DoctorStatus" AS ENUM ('ACTIVE', 'ON_LEAVE');

-- AlterTable DoctorProfile
ALTER TABLE "DoctorProfile"
  ADD COLUMN "firstName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "lastName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "bio" VARCHAR(1000),
  ADD COLUMN "status" "DoctorStatus" NOT NULL DEFAULT 'ACTIVE';

-- Backfill DoctorProfile fields from linked User (falling back to DoctorProfile.fullName)
UPDATE "DoctorProfile" dp
SET
  "firstName" = CASE
    WHEN u."firstName" <> '' THEN u."firstName"
    ELSE split_part(TRIM(dp."fullName"), ' ', 1)
  END,
  "lastName" = CASE
    WHEN u."lastName" <> '' THEN u."lastName"
    WHEN strpos(TRIM(dp."fullName"), ' ') > 0
      THEN LTRIM(substr(TRIM(dp."fullName"), strpos(TRIM(dp."fullName"), ' ') + 1))
    ELSE ''
  END,
  "phone" = COALESCE(dp."phone", u."phone")
FROM "User" u
WHERE u."id" = dp."userId";

-- CreateTable TherapyCategory
CREATE TABLE "TherapyCategory" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "iconName" VARCHAR(64) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TherapyCategory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TherapyCategory_tenantId_name_key" ON "TherapyCategory"("tenantId", "name");
CREATE INDEX "TherapyCategory_tenantId_isActive_idx" ON "TherapyCategory"("tenantId", "isActive");

ALTER TABLE "TherapyCategory"
  ADD CONSTRAINT "TherapyCategory_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable TreatmentPackage
CREATE TABLE "TreatmentPackage" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "sessions" INTEGER NOT NULL,
    "cost" DECIMAL(10,2) NOT NULL,
    "iconName" VARCHAR(64) NOT NULL,
    "colorHex" VARCHAR(7) NOT NULL,
    "features" TEXT[],
    "isPopular" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreatmentPackage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TreatmentPackage_sessions_check" CHECK ("sessions" >= 1),
    CONSTRAINT "TreatmentPackage_cost_check" CHECK ("cost" >= 0)
);

CREATE UNIQUE INDEX "TreatmentPackage_tenantId_title_key" ON "TreatmentPackage"("tenantId", "title");
CREATE INDEX "TreatmentPackage_tenantId_isActive_idx" ON "TreatmentPackage"("tenantId", "isActive");

ALTER TABLE "TreatmentPackage"
  ADD CONSTRAINT "TreatmentPackage_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
