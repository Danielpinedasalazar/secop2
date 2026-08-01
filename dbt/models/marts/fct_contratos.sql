{{ config(
    materialized = 'table',
    partition_by = {
        'field': 'fecha_de_firma',
        'data_type': 'date',
        'granularity': 'month'
    },
    cluster_by = ['entidad_sk', 'modalidad_contratacion', 'departamento']
) }}

-- Full rebuild, not incremental. Measured: 1.06 GiB per build (bq --dry_run),
-- ~3% of the monthly free tier at daily cadence. insert_overwrite would save
-- almost nothing and risks replacing a complete month with a partial one.

with contratos as (

    select * from {{ ref('stg_contratos') }}

),

final as (

    select

        -- Degenerate dimension: the natural key. Stays in the fact because
        -- there is nothing else to say about a contract ID.
        id_contrato,

        -- Foreign keys. Built with the SAME macros the dimensions use, so
        -- the two can never drift apart.
        {{ entidad_sk('nit_entidad', 'nombre_entidad') }} as entidad_sk,
        {{ proveedor_sk('documento_proveedor') }}         as proveedor_sk,

        -- Dates
        fecha_de_firma,
        fecha_inicio,
        fecha_fin,

        -- Measures: the only columns that belong inside SUM().
        -- No ratios stored here — see note below.
        valor_del_contrato,
        valor_pagado,

        -- Contract-level attributes. These describe the CONTRACT, not the
        -- entity or the supplier, so they cannot live in a dimension.
        modalidad_contratacion,
        tipo_de_contrato,
        estado_contrato,
        origen_recursos,
        destino_gasto,
        es_pyme,

        -- Deliberate denormalisation: departamento is an entity attribute
        -- and also lives in dim_entidad. Duplicated here ONLY so it can be
        -- a clustering column without forcing a join. Documented, not hidden.
        departamento,

        -- Locked business definitions. Stored so that the aggregate, the API
        -- and any ad-hoc query cannot disagree about what "direct" means.
        -- Locked business definitions. Stored so the aggregate, the API and
        -- any ad-hoc query cannot disagree about what these words mean.
        --
        -- NOTE: 'Contratación directa' and 'Contratación Directa (con ofertas)'
        -- are BOTH direct contracting. Counting only the first undercounts by
        -- 70,496 contracts. Found by grouping the raw column, not by reading it.
        modalidad_contratacion in ('{{ var("modalidades_directas") | join("','") }}')
            as es_contratacion_directa,

        case
            when modalidad_contratacion in ('{{ var("modalidades_directas") | join("','") }}')
                then 'Directa'
            when modalidad_contratacion in (
                    'Contratación régimen especial',
                    'Contratación régimen especial (con ofertas)')
                then 'Régimen especial'
            when modalidad_contratacion = 'Mínima cuantía'
                then 'Mínima cuantía'
            when modalidad_contratacion in (
                    'Selección Abreviada de Menor Cuantía',
                    'Selección abreviada subasta inversa',
                    'Seleccion Abreviada Menor Cuantia Sin Manifestacion Interes')
                then 'Selección abreviada'
            when modalidad_contratacion in (
                    'Licitación pública',
                    'Licitación pública Obra Publica',
                    'Licitación Pública Acuerdo Marco de Precios',
                    'Concurso de méritos abierto',
                    'Concurso de méritos con precalificación')
                then 'Competitiva abierta'
            when modalidad_contratacion = 'No Definido'
                then 'No definido'
            -- 'Enajenación de bienes' (494 rows) lands here deliberately.
            -- It is asset disposal, not procurement — different process
            -- entirely, and too small to justify its own bucket.
            else 'Otra'
        end as modalidad_grupo,

        estado_contrato in ('{{ var("estados_finalizados") | join("','") }}')
            as es_finalizado,

        -- Lineage: which load produced this row.
        ingestion_date,
        extracted_at

    from contratos

)

select * from final