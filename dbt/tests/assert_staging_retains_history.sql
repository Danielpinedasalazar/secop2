-- The whole reason stg_contratos is incremental, asserted rather than trusted.
--
-- The failure this guards is silent by construction: if staging is ever
-- rebuilt from a secop_raw whose backfill partition has expired, it becomes a
-- ~90-day window. No error, no warning, just a much smaller number that every
-- mart inherits and the API serves with a 200.
--
-- Pre-2020 contracts are the cleanest tripwire. Measured 2026-08-05: staging
-- holds 309,176 of them, and only 117 have been re-ingested since 2026-08-01.
-- So after a truncating rebuild this count collapses from ~309k to ~100 --
-- three orders of magnitude, with enormous margin either side of the floor.
--
-- The count cannot shrink under correct operation: contracts signed before
-- 2020 are not going to stop having been signed before 2020. It only moves if
-- history was lost.

select
    count(*) as contratos_pre_2020

from {{ ref('stg_contratos') }}
where fecha_de_firma < '2020-01-01'

having count(*) < {{ var('piso_historico', 250000) }}
