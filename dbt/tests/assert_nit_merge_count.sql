{{ config(severity='warn') }}

-- Truncating the DV should merge exactly 129 NITs into an existing 9-digit
-- twin. 129 is a snapshot of today's source, not an invariant: a new entity
-- adopting the DV alongside an existing twin makes it 130, which is a correct
-- merge. So this is drift detection, not a structural guarantee — warn.
-- A jump to 400 means the source changed shape and dim_entidad is about to be
-- rebuilt around something you haven't looked at.

with counts as (
    select
        count(distinct nit_entidad_raw) as raw_nits,
        count(distinct nit_entidad)     as norm_nits
    from {{ ref('stg_contratos') }}
)

select * from counts
where raw_nits - norm_nits != 129