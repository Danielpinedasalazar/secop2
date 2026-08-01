{{ config(materialized='table') }}

-- No partition or cluster. ~200k rows, a few MB. Same reasoning as
-- dim_entidad: pruning machinery on a table this small is pure overhead.
--
-- Purpose is cost, not analysis. The dashboard hits BigQuery on every page
-- load; letting it scan the 1.3 GB fact table each time is how a free-tier
-- project starts producing a bill.

with contratos as (

    select * from {{ ref('fct_contratos') }}

),

agregado as (

    select

        entidad_sk,
        extract(year from fecha_de_firma) as anio,
        modalidad_grupo,

        -- Counts and sums only. NO RATES — see note below.
        count(*)                                as contratos,
        sum(valor_del_contrato)                 as valor_total,

        -- The denominator, made visible. SUM() skips NULLs silently, and
        -- 40,858 contracts have a nulled zero value. Without this column
        -- you cannot tell a small total from an unreported one.
        countif(valor_del_contrato is null)     as contratos_sin_valor,

        -- Q3: end-of-year rush. Kept as two extra measures instead of
        -- adding month to the grain, which would multiply rows by ~12
        -- to answer a question about exactly two months.
        countif(extract(month from fecha_de_firma) in (11, 12))
            as contratos_nov_dic,
        sum(case when extract(month from fecha_de_firma) in (11, 12)
                 then valor_del_contrato end)
            as valor_nov_dic,

        -- Context for Q2: concentration is meaningless without entity size.
        count(distinct proveedor_sk)            as proveedores

    from contratos
    group by 1, 2, 3

),

con_totales as (

    select
        *,
        -- The entity-year total, attached to every row of that entity-year.
        sum(contratos)    over (partition by entidad_sk, anio) as contratos_anio,
        sum(valor_total)  over (partition by entidad_sk, anio) as valor_anio

    from agregado

)

select * from con_totales