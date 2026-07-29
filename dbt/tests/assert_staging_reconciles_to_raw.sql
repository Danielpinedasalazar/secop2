-- Row-count reconciliation. staging = raw signed contracts minus duplicates.
-- Catches a dedup window that silently dropped more than it should - the
-- failure mode where everything looks fine and 5% of rows are gone.

with raw_signed as (
    select count(distinct json_value(payload.id_contrato)) as n
    from {{ source('secop_raw', 'contratos') }}
    where ingestion_date >= '2015-01-01'
      and json_value(payload.fecha_de_firma) is not null
),

staged as (
    select count(*) as n from {{ ref('stg_contratos') }}
)

select raw_signed.n as raw_n, staged.n as staged_n
from raw_signed cross join staged
where raw_signed.n != staged.n