-- AlterTable
ALTER TABLE "User" ADD COLUMN     "sendInfoEmails" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "sessionsValidAfter" TIMESTAMP(3);

