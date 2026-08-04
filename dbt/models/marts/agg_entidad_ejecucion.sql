{{ config(materialized='table') }}

-- Q4. One row per contracting unit. Grain is entity ONLY, deliberately:
-- metric 2 is a median, and medians do not roll up. A median stored per
-- year cannot be combined into a median across years, so this table must
-- be built at exactly the grain it is published at.
--
-- Scope settled in section 10. Every filter here is a decision, not a
-- convenience:
--   estado_contrato finished  -> an in-progress contract legitimately
--                                shows low payment
--   fecha_de_firma >= 2022    -> before that, payment reporting coverage
--                                is under ~62% and falling
--   tipo_de_contrato != Comodato -> a gratuitous asset loan has no payment
--                                by definition; 99.9% zero is correct data
--   valor_del_contrato > 0    -> it is the denominator

with base as (

    select
        entidad_sk,
        valor_del_contrato,
        valor_pagado
    from {{ ref('fct_contratos') }}
    where es_finalizado
      and fecha_de_firma >= '2022-01-01'
      and tipo_de_contrato != 'Comodato'
      and valor_del_contrato > 0

),

final as (

    select

        entidad_sk,

        -- The denominator. Published, never hidden.
        count(*)                          as contratos_finalizados,

        -- METRIC 1 — reporting coverage.
        countif(valor_pagado > 0)         as contratos_con_pago,

        -- METRIC 2 — execution rate, over the reporting subset ONLY.
        -- The CASE is what restricts it: rows with no payment recorded
        -- become NULL, and APPROX_QUANTILES ignores NULLs.
        approx_quantiles(
            case when valor_pagado > 0
                 then valor_pagado / valor_del_contrato
            end, 100
        )[offset(50)]                     as ejecucion_mediana

    from base
    group by 1

)

select * from final