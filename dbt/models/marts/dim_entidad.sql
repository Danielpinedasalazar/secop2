{{ config(materialized='table') }}

-- No partition or cluster: 5,598 rows. Partitioning would add overhead
-- with no scan reduction — the whole table is under 1 MB.

with unidades as (

    select
        nit_entidad,
        nombre_entidad,
        any_value(departamento) as departamento,
        any_value(ciudad)       as ciudad,
        any_value(sector)       as sector,
        any_value(orden)        as orden,
        any_value(rama)         as rama,
        count(*)                as contratos

    from {{ ref('stg_contratos') }}
    group by 1, 2

    -- ANY_VALUE is safe here because we verified every attribute is constant
    -- within a unit: 0 units had more than one departamento/ciudad/sector.

),

con_unidades as (

    select
        *,
        count(*) over (partition by nit_entidad) as unidades_por_nit

    from unidades

),

final as (

    select
        to_hex(md5(concat(nit_entidad, '|', nombre_entidad))) as entidad_sk,
        nit_entidad,
        nombre_entidad,
        trim(regexp_replace(nombre_entidad, r'^[\.\s]+|[\*/\.\s]+$', '')) as nombre_entidad_display,
        departamento,
        ciudad,
        sector,
        orden,
        rama,
        unidades_por_nit,
        contratos

    from con_unidades

)

select * from final