-- Preserve the oldest consultation thread for each user pair as the canonical
-- direct conversation. Remaining legacy duplicates stay readable and are
-- merged by the application using their member pair.
WITH direct_candidates AS (
    SELECT
        c.id,
        c.created_at,
        json_agg(cm.user_id ORDER BY cm.user_id)::text AS direct_key
    FROM conversations c
    JOIN conversation_members cm ON cm.conversation_id = c.id
    WHERE c.rental_id IS NULL
    GROUP BY c.id, c.created_at
    HAVING COUNT(*) = 2
), canonical AS (
    SELECT
        id,
        direct_key,
        ROW_NUMBER() OVER (PARTITION BY direct_key ORDER BY created_at, id) AS row_number
    FROM direct_candidates
)
UPDATE conversations c
SET direct_key = canonical.direct_key
FROM canonical
WHERE c.id = canonical.id
  AND canonical.row_number = 1;
