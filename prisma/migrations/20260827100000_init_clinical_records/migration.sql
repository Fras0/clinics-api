-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('PENDING', 'SCHEDULED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PrescriptionStatus" AS ENUM ('ISSUED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FollowUpNotificationType" AS ENUM ('CREATED', 'SCHEDULED', 'CANCELLED', 'DUE_REMINDER');

-- CreateEnum
CREATE TYPE "ClinicalAccessOutcome" AS ENUM ('GRANTED', 'REFUSED');

-- CreateTable
CREATE TABLE "MedicalRecord" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "appointmentId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "doctorId" UUID NOT NULL,
    "clinicId" UUID NOT NULL,
    "chiefComplaint" VARCHAR(500) NOT NULL,
    "diagnosis" VARCHAR(2000),
    "clinicalNotes" TEXT,
    "temperatureCelsius" DECIMAL(4,1),
    "systolicMmHg" INTEGER,
    "diastolicMmHg" INTEGER,
    "pulseBpm" INTEGER,
    "respiratoryRatePerMin" INTEGER,
    "oxygenSaturationPct" INTEGER,
    "weightKg" DECIMAL(5,2),
    "heightCm" DECIMAL(4,1),
    "lateEntry" BOOLEAN NOT NULL DEFAULT false,
    "lateEntryGrantId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MedicalRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicalRecordRevision" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recordId" UUID NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "chiefComplaint" VARCHAR(500) NOT NULL,
    "diagnosis" VARCHAR(2000),
    "clinicalNotes" TEXT,
    "temperatureCelsius" DECIMAL(4,1),
    "systolicMmHg" INTEGER,
    "diastolicMmHg" INTEGER,
    "pulseBpm" INTEGER,
    "respiratoryRatePerMin" INTEGER,
    "oxygenSaturationPct" INTEGER,
    "weightKg" DECIMAL(5,2),
    "heightCm" DECIMAL(4,1),
    "amendedById" UUID NOT NULL,
    "amendedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MedicalRecordRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicalRecordAddendum" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recordId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "authorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MedicalRecordAddendum_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicalRecordLateEntryGrant" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "appointmentId" UUID NOT NULL,
    "authorizedById" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "MedicalRecordLateEntryGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Prescription" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recordId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "doctorId" UUID NOT NULL,
    "clinicId" UUID NOT NULL,
    "closingNote" VARCHAR(1000),
    "status" "PrescriptionStatus" NOT NULL DEFAULT 'ISSUED',
    "cancellationReason" VARCHAR(500),
    "cancelledById" UUID,
    "cancelledAt" TIMESTAMP(3),
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Prescription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrescriptionItem" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "prescriptionId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "medicationName" VARCHAR(200) NOT NULL,
    "dosage" VARCHAR(100) NOT NULL,
    "frequency" VARCHAR(100) NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "instructions" VARCHAR(500),

    CONSTRAINT "PrescriptionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowUp" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recordId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "recommendingDoctorId" UUID NOT NULL,
    "clinicId" UUID NOT NULL,
    "timeframeDays" INTEGER NOT NULL,
    "recommendedDate" DATE NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "FollowUpStatus" NOT NULL DEFAULT 'PENDING',
    "linkedAppointmentId" UUID,
    "substitutedDoctorReason" VARCHAR(500),
    "dismissedById" UUID,
    "dismissalReason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FollowUp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowUpNotification" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "followUpId" UUID NOT NULL,
    "type" "FollowUpNotificationType" NOT NULL,
    "emittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FollowUpNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicalAccessAudit" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "requesterId" UUID NOT NULL,
    "requesterRole" "Role" NOT NULL,
    "subjectPatientId" UUID,
    "resource" VARCHAR(64) NOT NULL,
    "resourceId" UUID,
    "outcome" "ClinicalAccessOutcome" NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicalAccessAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecord_appointmentId_key" ON "MedicalRecord"("appointmentId");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecord_lateEntryGrantId_key" ON "MedicalRecord"("lateEntryGrantId");

-- CreateIndex
CREATE INDEX "MedicalRecord_patientId_createdAt_idx" ON "MedicalRecord"("patientId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "MedicalRecord_doctorId_idx" ON "MedicalRecord"("doctorId");

-- CreateIndex
CREATE INDEX "MedicalRecord_clinicId_idx" ON "MedicalRecord"("clinicId");

-- CreateIndex
CREATE INDEX "MedicalRecordRevision_recordId_idx" ON "MedicalRecordRevision"("recordId");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecordRevision_recordId_revisionNumber_key" ON "MedicalRecordRevision"("recordId", "revisionNumber");

-- CreateIndex
CREATE INDEX "MedicalRecordAddendum_recordId_createdAt_idx" ON "MedicalRecordAddendum"("recordId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecordLateEntryGrant_appointmentId_key" ON "MedicalRecordLateEntryGrant"("appointmentId");

-- CreateIndex
CREATE INDEX "Prescription_recordId_idx" ON "Prescription"("recordId");

-- CreateIndex
CREATE INDEX "Prescription_patientId_issuedAt_idx" ON "Prescription"("patientId", "issuedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "PrescriptionItem_prescriptionId_position_key" ON "PrescriptionItem"("prescriptionId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUp_recordId_key" ON "FollowUp"("recordId");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUp_linkedAppointmentId_key" ON "FollowUp"("linkedAppointmentId");

-- CreateIndex
CREATE INDEX "FollowUp_clinicId_status_recommendedDate_idx" ON "FollowUp"("clinicId", "status", "recommendedDate");

-- CreateIndex
CREATE INDEX "FollowUp_recommendingDoctorId_status_idx" ON "FollowUp"("recommendingDoctorId", "status");

-- CreateIndex
CREATE INDEX "FollowUpNotification_followUpId_emittedAt_idx" ON "FollowUpNotification"("followUpId", "emittedAt");

-- CreateIndex
CREATE INDEX "ClinicalAccessAudit_subjectPatientId_occurredAt_idx" ON "ClinicalAccessAudit"("subjectPatientId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "ClinicalAccessAudit_requesterId_occurredAt_idx" ON "ClinicalAccessAudit"("requesterId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "ClinicalAccessAudit_occurredAt_idx" ON "ClinicalAccessAudit"("occurredAt");

-- AddForeignKey
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_lateEntryGrantId_fkey" FOREIGN KEY ("lateEntryGrantId") REFERENCES "MedicalRecordLateEntryGrant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordRevision" ADD CONSTRAINT "MedicalRecordRevision_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "MedicalRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordRevision" ADD CONSTRAINT "MedicalRecordRevision_amendedById_fkey" FOREIGN KEY ("amendedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordAddendum" ADD CONSTRAINT "MedicalRecordAddendum_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "MedicalRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordAddendum" ADD CONSTRAINT "MedicalRecordAddendum_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordLateEntryGrant" ADD CONSTRAINT "MedicalRecordLateEntryGrant_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordLateEntryGrant" ADD CONSTRAINT "MedicalRecordLateEntryGrant_authorizedById_fkey" FOREIGN KEY ("authorizedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "MedicalRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrescriptionItem" ADD CONSTRAINT "PrescriptionItem_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "Prescription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "MedicalRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_recommendingDoctorId_fkey" FOREIGN KEY ("recommendingDoctorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_linkedAppointmentId_fkey" FOREIGN KEY ("linkedAppointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_dismissedById_fkey" FOREIGN KEY ("dismissedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUpNotification" ADD CONSTRAINT "FollowUpNotification_followUpId_fkey" FOREIGN KEY ("followUpId") REFERENCES "FollowUp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClinicalAccessAudit" ADD CONSTRAINT "ClinicalAccessAudit_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Vitals CHECK constraints (FR-005a)
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_temperatureCelsius_range"
  CHECK ("temperatureCelsius" IS NULL OR ("temperatureCelsius" >= 25.0 AND "temperatureCelsius" <= 45.0));

ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_systolicMmHg_range"
  CHECK ("systolicMmHg" IS NULL OR ("systolicMmHg" >= 50 AND "systolicMmHg" <= 300));

ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_diastolicMmHg_range"
  CHECK ("diastolicMmHg" IS NULL OR ("diastolicMmHg" >= 20 AND "diastolicMmHg" <= 200));

ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_pulseBpm_range"
  CHECK ("pulseBpm" IS NULL OR ("pulseBpm" >= 20 AND "pulseBpm" <= 300));

ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_respiratoryRatePerMin_range"
  CHECK ("respiratoryRatePerMin" IS NULL OR ("respiratoryRatePerMin" >= 4 AND "respiratoryRatePerMin" <= 80));

ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_oxygenSaturationPct_range"
  CHECK ("oxygenSaturationPct" IS NULL OR ("oxygenSaturationPct" >= 50 AND "oxygenSaturationPct" <= 100));

ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_weightKg_range"
  CHECK ("weightKg" IS NULL OR ("weightKg" >= 0.2 AND "weightKg" <= 500.00));

ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_heightCm_range"
  CHECK ("heightCm" IS NULL OR ("heightCm" >= 20.0 AND "heightCm" <= 260.0));

ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_blood_pressure_order"
  CHECK ("systolicMmHg" IS NULL OR "diastolicMmHg" IS NULL OR "systolicMmHg" > "diastolicMmHg");

-- Prescription and follow-up positive-day constraints
ALTER TABLE "PrescriptionItem" ADD CONSTRAINT "PrescriptionItem_durationDays_positive"
  CHECK ("durationDays" > 0);

ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_timeframeDays_positive"
  CHECK ("timeframeDays" > 0);

-- Partial unique indexes (FR-024, FR-031b)
CREATE UNIQUE INDEX "FollowUp_one_pending_per_record"
  ON "FollowUp" ("recordId")
  WHERE "status" = 'PENDING';

CREATE UNIQUE INDEX "FollowUpNotification_due_reminder_once"
  ON "FollowUpNotification" ("followUpId")
  WHERE "type" = 'DUE_REMINDER';
