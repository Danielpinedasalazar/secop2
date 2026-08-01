-- Fails if the fact table lost or gained rows relative to staging.
-- The fact applies no filters, so the counts must match exactly.

with counts as (

    select
        (select count(*) from {{ ref('stg_contratos') }}) as staging_rows,
        (select count(*) from {{ ref('fct_contratos') }}) as fact_rows

)

select *
from counts
where staging_rows != fact_rows