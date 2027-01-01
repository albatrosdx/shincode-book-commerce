-- Preflight before deploy. Resolve any returned rows with the owner first.
-- SELECT "userId", "bookId", count(*) FROM "Purchase"
-- GROUP BY "userId", "bookId" HAVING count(*) > 1;
-- Intentionally fail on duplicates. Never discard records of previous sales.
CREATE UNIQUE INDEX "Purchase_userId_bookId_key" ON "Purchase"("userId", "bookId");
