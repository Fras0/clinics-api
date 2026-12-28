-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- Recreate Role enum to add SUPER_ADMIN safely within one transaction
ALTER TYPE "Role" RENAME TO "Role_old";
CREATE TYPE "Role" AS ENUM ('SUPER_ADMIN', 'ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PATIENT');
ALTER TABLE "User" ALTER COLUMN "role" TYPE "Role" USING ("role"::text::"Role");
ALTER TABLE "AppointmentEvent" ALTER COLUMN "actorRole" TYPE "Role" USING ("actorRole"::text::"Role");
ALTER TABLE "ClinicalAccessAudit" ALTER COLUMN "requesterRole" TYPE "Role" USING ("requesterRole"::text::"Role");
DROP TYPE "Role_old";

-- CreateTable
CREATE TABLE "Tenant" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "TenantStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Tenant_slug_key" ON "Tenant"("slug");
CREATE INDEX "Tenant_status_idx" ON "Tenant"("status");

-- Insert deterministic default tenant for zero-data-loss backfill
INSERT INTO "Tenant" ("id", "slug", "name", "status", "createdAt", "updatedAt")
VALUES (
    '00000000-0000-4000-8000-000000000001'::uuid,
    'default',
    'Default Practice',
    'ACTIVE',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
)
ON CONFLICT ("slug") DO NOTHING;

-- Add nullable tenantId columns to all 13 tenant-owned tables
ALTER TABLE "User" ADD COLUMN "tenantId" UUID;
ALTER TABLE "Clinic" ADD COLUMN "tenantId" UUID;
ALTER TABLE "DoctorWorkingWindow" ADD COLUMN "tenantId" UUID;
ALTER TABLE "DoctorTimeOff" ADD COLUMN "tenantId" UUID;
ALTER TABLE "ReceptionistClinicAssignment" ADD COLUMN "tenantId" UUID;
ALTER TABLE "Appointment" ADD COLUMN "tenantId" UUID;
ALTER TABLE "AppointmentEvent" ADD COLUMN "tenantId" UUID;
ALTER TABLE "MedicalRecord" ADD COLUMN "tenantId" UUID;
ALTER TABLE "Prescription" ADD COLUMN "tenantId" UUID;
ALTER TABLE "FollowUp" ADD COLUMN "tenantId" UUID;
ALTER TABLE "ClinicalAccessAudit" ADD COLUMN "tenantId" UUID;
ALTER TABLE "RadiologyRecord" ADD COLUMN "tenantId" UUID;
ALTER TABLE "DiagnosticDiagram" ADD COLUMN "tenantId" UUID;

-- Backfill existing rows to the default tenant
UPDATE "User" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL AND "role" <> 'SUPER_ADMIN';
UPDATE "Clinic" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "DoctorWorkingWindow" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "DoctorTimeOff" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "ReceptionistClinicAssignment" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "Appointment" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "AppointmentEvent" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "MedicalRecord" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "Prescription" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "FollowUp" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "ClinicalAccessAudit" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "RadiologyRecord" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;
UPDATE "DiagnosticDiagram" SET "tenantId" = '00000000-0000-4000-8000-000000000001'::uuid WHERE "tenantId" IS NULL;

-- Enforce NOT NULL on all 12 non-User tables
ALTER TABLE "Clinic" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "DoctorWorkingWindow" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "DoctorTimeOff" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "ReceptionistClinicAssignment" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Appointment" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "AppointmentEvent" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "MedicalRecord" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Prescription" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "FollowUp" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "ClinicalAccessAudit" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "RadiologyRecord" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "DiagnosticDiagram" ALTER COLUMN "tenantId" SET NOT NULL;

-- Enforce User role/tenant invariant
ALTER TABLE "User"
  ADD CONSTRAINT "User_role_tenant_check"
  CHECK (
    ("role" = 'SUPER_ADMIN' AND "tenantId" IS NULL)
    OR ("role" <> 'SUPER_ADMIN' AND "tenantId" IS NOT NULL)
  );

-- Replace global unique constraints with tenant-scoped unique constraints
DROP INDEX "User_email_key";
CREATE UNIQUE INDEX "User_tenantId_email_key" ON "User"("tenantId", "email");
CREATE UNIQUE INDEX "User_super_admin_email_key" ON "User"("email") WHERE "tenantId" IS NULL;

DROP INDEX "Clinic_name_key";
CREATE UNIQUE INDEX "Clinic_tenantId_name_key" ON "Clinic"("tenantId", "name");

-- Tenant-scoped indexes
CREATE INDEX "User_tenantId_idx" ON "User"("tenantId");
CREATE INDEX "User_tenantId_role_status_idx" ON "User"("tenantId", "role", "status");
CREATE INDEX "Clinic_tenantId_isActive_idx" ON "Clinic"("tenantId", "isActive");
CREATE INDEX "DoctorWorkingWindow_tenantId_doctorId_weekday_idx" ON "DoctorWorkingWindow"("tenantId", "doctorId", "weekday");
CREATE INDEX "DoctorWorkingWindow_tenantId_clinicId_idx" ON "DoctorWorkingWindow"("tenantId", "clinicId");
CREATE INDEX "DoctorTimeOff_tenantId_doctorId_startsAt_idx" ON "DoctorTimeOff"("tenantId", "doctorId", "startsAt");
CREATE INDEX "ReceptionistClinicAssignment_tenantId_userId_idx" ON "ReceptionistClinicAssignment"("tenantId", "userId");
CREATE INDEX "ReceptionistClinicAssignment_tenantId_clinicId_idx" ON "ReceptionistClinicAssignment"("tenantId", "clinicId");
CREATE INDEX "Appointment_tenantId_doctorId_startsAt_idx" ON "Appointment"("tenantId", "doctorId", "startsAt");
CREATE INDEX "Appointment_tenantId_patientId_startsAt_idx" ON "Appointment"("tenantId", "patientId", "startsAt");
CREATE INDEX "Appointment_tenantId_clinicId_startsAt_idx" ON "Appointment"("tenantId", "clinicId", "startsAt");
CREATE INDEX "AppointmentEvent_tenantId_appointmentId_idx" ON "AppointmentEvent"("tenantId", "appointmentId");
CREATE INDEX "MedicalRecord_tenantId_patientId_idx" ON "MedicalRecord"("tenantId", "patientId");
CREATE INDEX "MedicalRecord_tenantId_doctorId_idx" ON "MedicalRecord"("tenantId", "doctorId");
CREATE INDEX "Prescription_tenantId_patientId_idx" ON "Prescription"("tenantId", "patientId");
CREATE INDEX "Prescription_tenantId_recordId_idx" ON "Prescription"("tenantId", "recordId");
CREATE INDEX "FollowUp_tenantId_status_recommendedDate_idx" ON "FollowUp"("tenantId", "status", "recommendedDate");
CREATE INDEX "FollowUp_tenantId_patientId_idx" ON "FollowUp"("tenantId", "patientId");
CREATE INDEX "ClinicalAccessAudit_tenantId_occurredAt_idx" ON "ClinicalAccessAudit"("tenantId", "occurredAt");
CREATE INDEX "ClinicalAccessAudit_tenantId_subjectPatientId_occurredAt_idx" ON "ClinicalAccessAudit"("tenantId", "subjectPatientId", "occurredAt");
CREATE INDEX "RadiologyRecord_tenantId_patientId_createdAt_idx" ON "RadiologyRecord"("tenantId", "patientId", "createdAt");
CREATE INDEX "DiagnosticDiagram_tenantId_patientId_createdAt_idx" ON "DiagnosticDiagram"("tenantId", "patientId", "createdAt");

-- Foreign keys to Tenant
ALTER TABLE "User" ADD CONSTRAINT "User_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Clinic" ADD CONSTRAINT "Clinic_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DoctorWorkingWindow" ADD CONSTRAINT "DoctorWorkingWindow_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DoctorTimeOff" ADD CONSTRAINT "DoctorTimeOff_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReceptionistClinicAssignment" ADD CONSTRAINT "ReceptionistClinicAssignment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AppointmentEvent" ADD CONSTRAINT "AppointmentEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClinicalAccessAudit" ADD CONSTRAINT "ClinicalAccessAudit_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RadiologyRecord" ADD CONSTRAINT "RadiologyRecord_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DiagnosticDiagram" ADD CONSTRAINT "DiagnosticDiagram_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
