-- AlterTable
ALTER TABLE "User" ADD COLUMN "sessionsInvalidBefore" TIMESTAMPTZ NOT NULL DEFAULT '1970-01-01 00:00:00+00'::timestamptz;

-- Suspension and later reactivation both change status, so both bump the cutoff.
CREATE OR REPLACE FUNCTION user_status_sessions_invalid_before()
RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW."sessionsInvalidBefore" = now();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER user_status_sessions_invalid_before
BEFORE UPDATE ON "User"
FOR EACH ROW
EXECUTE FUNCTION user_status_sessions_invalid_before();
