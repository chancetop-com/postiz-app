-- AlterTable
ALTER TABLE "User" ADD COLUMN     "reviewAskCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reviewAskedAt" TIMESTAMP(3),
ADD COLUMN     "reviewBannerClosedAt" TIMESTAMP(3),
ADD COLUMN     "reviewClickedAt" TIMESTAMP(3),
ADD COLUMN     "reviewOptOutAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Credits" ADD COLUMN     "mediaId" TEXT,
ADD COLUMN     "source" TEXT;

-- AlterTable
ALTER TABLE "Post" ADD COLUMN     "publishedAt" TIMESTAMP(3);
