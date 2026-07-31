{{
    config(
        materialized='table',
        partition_by={'field': 'fecha_de_firma', 'data_type': 'date', 'granularity': 'month'},
        cluster_by=['departamento', 'tipo_de_contrato', 'nombre_entidad'],
    )
}}

/*
  Staging: one row per contract.

  - extracts the JSON payload into typed columns
  - casts identifiers to STRING (NITs are identifiers, not quantities)
  - nulls out impossible dates (source contains year 19 and year 8201)
  - normalises the casing the publisher is inconsistent about
  - deduplicates on id_contrato, keeping the most recently ingested row
*/

with source as (

    -- Import CTE: raw data, no logic.
    -- The ingestion_date filter is mandatory - raw has
    -- require_partition_filter = True, so an unfiltered scan is rejected.
    select *
    from {{ source('secop_raw', 'contratos') }}
    where ingestion_date >= '2015-01-01'

),

extracted as (

    select
        -- identifiers ------------------------------------------------------
        json_value(payload.id_contrato)               as id_contrato,
        json_value(payload.referencia_del_contrato)   as referencia_contrato,
        json_value(payload.proceso_de_compra)         as proceso_de_compra,

        -- entity -----------------------------------------------------------
        -- nit_entidad is typed `number` at source but is an identifier.
        -- Leaving it numeric destroys leading zeros and breaks joins.
        json_value(payload.nit_entidad)               as nit_entidad_raw,
        trim(json_value(payload.nombre_entidad))      as nombre_entidad,
        json_value(payload.departamento)              as departamento,
        json_value(payload.ciudad)                    as ciudad,
        json_value(payload.orden)                     as orden,
        json_value(payload.rama)                      as rama,
        json_value(payload.entidad_centralizada)      as entidad_centralizada,
        json_value(payload.codigo_entidad)            as codigo_entidad,

        -- supplier ---------------------------------------------------------
        -- Join on documento_proveedor, never on proveedor_adjudicado:
        -- the name is free text and inconsistently spelled.
        json_value(payload.documento_proveedor)       as documento_proveedor,
        trim(json_value(payload.proveedor_adjudicado)) as proveedor_adjudicado,
        json_value(payload.tipodocproveedor)          as tipo_doc_proveedor,
        json_value(payload.es_pyme)                   as es_pyme,

        -- classification ---------------------------------------------------
        json_value(payload.estado_contrato)           as estado_contrato_raw,
        json_value(payload.tipo_de_contrato)          as tipo_de_contrato,
        json_value(payload.modalidad_de_contratacion) as modalidad_contratacion,
        json_value(payload.sector)                    as sector_raw,
        json_value(payload.objeto_del_contrato)       as objeto_del_contrato,

        -- dates ------------------------------------------------------------
        -- Source has no timezone offset, so DATETIME. TIMESTAMP would impose
        -- a UTC assumption that isn't in the data and shift dates silently.
        safe_cast(json_value(payload.fecha_de_firma) as datetime)               as fecha_de_firma_dt,
        safe_cast(json_value(payload.fecha_de_inicio_del_contrato) as datetime) as fecha_inicio_dt,
        safe_cast(json_value(payload.fecha_de_fin_del_contrato) as datetime)    as fecha_fin_dt,
        safe_cast(json_value(payload.ultima_actualizacion) as datetime)         as ultima_actualizacion_dt,

        -- money ------------------------------------------------------------
        -- NUMERIC, not FLOAT64: these are currency amounts and binary floats
        -- accumulate rounding error when summed over millions of rows.
        safe_cast(json_value(payload.valor_del_contrato) as numeric)  as valor_del_contrato,
        safe_cast(json_value(payload.valor_pagado) as numeric)        as valor_pagado,
        safe_cast(json_value(payload.valor_facturado) as numeric)     as valor_facturado,
        safe_cast(json_value(payload.saldo_cdp) as numeric)           as saldo_cdp,

        -- funding ----------------------------------------------------------
        json_value(payload.origen_de_los_recursos)    as origen_recursos,
        json_value(payload.destino_gasto)             as destino_gasto,
        json_value(payload.urlproceso.url)            as url_proceso,

        -- audit --------------------------------------------------------------
        ingestion_date,
        extracted_at,
        run_id,
        source_fingerprint

    from source

),

cleaned as (

    select
        id_contrato,
        nullif(referencia_contrato, '-')  as referencia_contrato,
        proceso_de_compra,

        nit_entidad_raw,
        substr(nit_entidad_raw, 1, 9) as nit_entidad,
        nombre_entidad,
        departamento,
        ciudad,
        orden,
        rama,
        entidad_centralizada,
        codigo_entidad,

        -- Placeholder IDs, nulled. The column has zero NULLs and zero empty
        -- strings at source, which reads as perfect coverage and isn't:
        -- 'No Definido' alone covers 14,915 contracts across 13,693 different
        -- supplier names. Same trap as valor_pagado = 0 — a sentinel hides the
        -- gap from every not_null test.
        --
        -- NOT truncated, unlike nit_entidad. Length 10 here is 97.5% cédulas,
        -- so substr(x,1,9) would merge two different people. For entities that
        -- collision was impossible by construction; here it is guaranteed.
        case
            when regexp_contains(documento_proveedor, r'^0+$') then null
            when upper(trim(documento_proveedor)) in (
                'NO DEFINIDO', 'N/A', 'NA', 'N.A.', 'X', '.',
                'NIT', 'AAAAA', '1', '999999999', '900000000'
            ) then null
            else documento_proveedor
        end as documento_proveedor,
        proveedor_adjudicado,
        tipo_doc_proveedor,
        es_pyme = 'Si' as es_pyme,

        -- The publisher mixes casing within a single column. Explicit mapping
        -- rather than INITCAP, which would mangle 'No aplica/No pertenece'.
        case estado_contrato_raw
            when 'terminado'         then 'Terminado'
            when 'cedido'            then 'Cedido'
            when 'enviado Proveedor' then 'Enviado Proveedor'
            else estado_contrato_raw
        end as estado_contrato,

        tipo_de_contrato,
        modalidad_contratacion,

        case sector_raw
            when 'defensa'     then 'Defensa'
            when 'deportes'    then 'Deportes'
            when 'agricultura' then 'Agricultura'
            when 'interior'    then 'Interior'
            else sector_raw
        end as sector,

        objeto_del_contrato,

        -- fecha_de_firma is the one clean date column (2015-2026) and the only
        -- one safe to partition on. The others contain data-entry errors —
        -- year 19, year 8201 — which BigQuery rejects outright as partition
        -- values. Null them and count them in a test rather than dropping rows.
        date(fecha_de_firma_dt) as fecha_de_firma,

        case when fecha_inicio_dt between '2010-01-01' and '2040-12-31'
             then date(fecha_inicio_dt) end as fecha_inicio,
        case when fecha_fin_dt between '2010-01-01' and '2040-12-31'
             then date(fecha_fin_dt) end as fecha_fin,
        case when ultima_actualizacion_dt between '2010-01-01' and '2040-12-31'
             then date(ultima_actualizacion_dt) end as ultima_actualizacion,

        -- Zero-value contracts are a real data quality problem and dividing by
        -- them produces garbage execution rates. Null now, count in a test.
        nullif(valor_del_contrato, 0) as valor_del_contrato,
        valor_pagado,
        valor_facturado,
        saldo_cdp,

        origen_recursos,
        destino_gasto,
        url_proceso,

        ingestion_date,
        extracted_at,
        run_id,
        source_fingerprint

    from extracted

    -- Unsigned contracts (drafts, cancellations) have no signature date.
    -- Excluding them is correct scoping, not data loss — and it is required,
    -- because a NULL partition column would land everything in one partition.
    where fecha_de_firma_dt is not null

)

select * from cleaned

-- Deduplication. Two independent causes:
--   1. 309 byte-identical duplicate pairs at source
--   2. once incrementals run, a contract appears once per ingestion_date
-- ingestion_date DESC handles (2); extracted_at DESC breaks same-day ties;
-- (1) resolves arbitrarily, which is correct because the rows are identical.
qualify row_number() over (
    partition by id_contrato
    order by ingestion_date desc, extracted_at desc
) = 1