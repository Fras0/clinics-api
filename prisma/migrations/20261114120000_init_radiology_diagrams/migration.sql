-- CreateEnum
CREATE TYPE "ScanType" AS ENUM ('XRAY', 'MRI', 'CT_SCAN', 'ULTRASOUND');

-- CreateEnum
CREATE TYPE "RadiologyFileStatus" AS ENUM ('AVAILABLE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DiagramCategory" AS ENUM ('LINE_CHART', 'BAR_CHART', 'RADAR_CHART');

-- CreateTable
CREATE TABLE "RadiologyRecord" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "patientId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "scanType" "ScanType" NOT NULL,
    "bodyPart" VARCHAR(100) NOT NULL,
    "displayName" VARCHAR(255) NOT NULL,
    "mimeType" VARCHAR(64) NOT NULL,
    "fileSizeBytes" INTEGER NOT NULL,
    "storageKey" VARCHAR(256) NOT NULL,
    "status" "RadiologyFileStatus" NOT NULL DEFAULT 'AVAILABLE',
    "impression" VARCHAR(4000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RadiologyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RadiologyImpressionRevision" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recordId" UUID NOT NULL,
    "impression" VARCHAR(4000),
    "authorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RadiologyImpressionRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiagnosticDiagram" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "patientId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "testName" VARCHAR(120) NOT NULL,
    "category" "DiagramCategory" NOT NULL,
    "unit" VARCHAR(40),
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "referenceLower" DECIMAL(12,4),
    "referenceUpper" DECIMAL(12,4),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiagnosticDiagram_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LineChartPoint" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "diagramId" UUID NOT NULL,
    "measuredAt" TIMESTAMP(3) NOT NULL,
    "value" DECIMAL(12,4) NOT NULL,

    CONSTRAINT "LineChartPoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChartItem" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "diagramId" UUID NOT NULL,
    "label" VARCHAR(80) NOT NULL,
    "value" DECIMAL(12,4) NOT NULL,
    "referenceLower" DECIMAL(12,4),
    "referenceUpper" DECIMAL(12,4),
    "sortOrder" INTEGER NOT NULL,

    CONSTRAINT "ChartItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RadiologyRecord_storageKey_key" ON "RadiologyRecord"("storageKey");

-- CreateIndex
CREATE INDEX "RadiologyRecord_patientId_createdAt_idx" ON "RadiologyRecord"("patientId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "RadiologyRecord_authorId_idx" ON "RadiologyRecord"("authorId");

-- CreateIndex
CREATE INDEX "RadiologyImpressionRevision_recordId_createdAt_idx" ON "RadiologyImpressionRevision"("recordId", "createdAt");

-- CreateIndex
CREATE INDEX "DiagnosticDiagram_patientId_recordedAt_idx" ON "DiagnosticDiagram"("patientId", "recordedAt" DESC);

-- CreateIndex
CREATE INDEX "DiagnosticDiagram_patientId_category_recordedAt_idx" ON "DiagnosticDiagram"("patientId", "category", "recordedAt" DESC);

-- CreateIndex
CREATE INDEX "DiagnosticDiagram_authorId_idx" ON "DiagnosticDiagram"("authorId");

-- CreateIndex
CREATE UNIQUE INDEX "LineChartPoint_diagramId_measuredAt_key" ON "LineChartPoint"("diagramId", "measuredAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChartItem_diagramId_label_key" ON "ChartItem"("diagramId", "label");

-- CreateIndex
CREATE UNIQUE INDEX "ChartItem_diagramId_sortOrder_key" ON "ChartItem"("diagramId", "sortOrder");

-- AddForeignKey
ALTER TABLE "RadiologyRecord" ADD CONSTRAINT "RadiologyRecord_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyRecord" ADD CONSTRAINT "RadiologyRecord_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyImpressionRevision" ADD CONSTRAINT "RadiologyImpressionRevision_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "RadiologyRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyImpressionRevision" ADD CONSTRAINT "RadiologyImpressionRevision_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiagnosticDiagram" ADD CONSTRAINT "DiagnosticDiagram_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiagnosticDiagram" ADD CONSTRAINT "DiagnosticDiagram_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineChartPoint" ADD CONSTRAINT "LineChartPoint_diagramId_fkey" FOREIGN KEY ("diagramId") REFERENCES "DiagnosticDiagram"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChartItem" ADD CONSTRAINT "ChartItem_diagramId_fkey" FOREIGN KEY ("diagramId") REFERENCES "DiagnosticDiagram"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RadiologyRecord checks. The configurable size cap stays out of the database.
ALTER TABLE "RadiologyRecord" ADD CONSTRAINT "RadiologyRecord_fileSizeBytes_positive"
  CHECK ("fileSizeBytes" > 0);

ALTER TABLE "RadiologyRecord" ADD CONSTRAINT "RadiologyRecord_mimeType_allowed"
  CHECK ("mimeType" IN ('image/jpeg', 'image/png', 'application/pdf'));

ALTER TABLE "RadiologyRecord" ADD CONSTRAINT "RadiologyRecord_bodyPart_trimmed"
  CHECK (char_length(btrim("bodyPart")) BETWEEN 1 AND 100);

ALTER TABLE "RadiologyRecord" ADD CONSTRAINT "RadiologyRecord_displayName_length"
  CHECK (char_length("displayName") BETWEEN 1 AND 255);

-- DiagnosticDiagram reference band: both ends or neither, ordered, and line charts only.
ALTER TABLE "DiagnosticDiagram" ADD CONSTRAINT "DiagnosticDiagram_reference_band_paired"
  CHECK (("referenceLower" IS NULL) = ("referenceUpper" IS NULL));

ALTER TABLE "DiagnosticDiagram" ADD CONSTRAINT "DiagnosticDiagram_reference_band_ordered"
  CHECK ("referenceLower" IS NULL OR "referenceLower" <= "referenceUpper");

ALTER TABLE "DiagnosticDiagram" ADD CONSTRAINT "DiagnosticDiagram_reference_band_line_only"
  CHECK ("category" = 'LINE_CHART' OR ("referenceLower" IS NULL AND "referenceUpper" IS NULL));

-- ChartItem reference band: both ends or neither, and ordered when set.
ALTER TABLE "ChartItem" ADD CONSTRAINT "ChartItem_reference_band_paired"
  CHECK (("referenceLower" IS NULL) = ("referenceUpper" IS NULL));

ALTER TABLE "ChartItem" ADD CONSTRAINT "ChartItem_reference_band_ordered"
  CHECK ("referenceLower" IS NULL OR "referenceLower" <= "referenceUpper");
