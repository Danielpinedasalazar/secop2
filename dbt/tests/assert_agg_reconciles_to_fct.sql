-- The aggregate must account for every contract and every peso.
-- A GROUP BY cannot invent rows, but a bad join or filter can lose them.

with totales as (

    select
        (select count(*)                from {{ ref('fct_contratos') }})         as fct_filas,
        (select sum(contratos)          from {{ ref('agg_entidad_modalidad') }}) as agg_filas,
        (select sum(valor_del_contrato) from {{ ref('fct_contratos') }})         as fct_valor,
        (select sum(valor_total)        from {{ ref('agg_entidad_modalidad') }}) as agg_valor

)

select *
from totales
where fct_filas != agg_filas
   or fct_valor != agg_valor