-- Overlap reconciliation. Rewritten, not deleted.
--
-- This test used to compare row COUNTS: staging should equal raw's distinct
-- signed contracts. That comparison dies with the incremental conversion.
-- secop_raw is now a rolling 90-day window and staging is the durable copy,
-- so staging is legitimately LARGER and an equality test would fail every day
-- from 2026-10-26 onward for a reason that is not a defect.
--
-- The signal it carried is still worth having -- it is the test that caught
-- the 301/309 duplicate discrepancy -- so reconcile the OVERLAP instead:
-- every signed contract that raw currently holds must be present in staging.
-- That catches the failure the count comparison was really guarding against,
-- an incremental load that silently dropped rows.
--
-- Scoped to the load window rather than to all 90 live days: the point is to
-- catch a bad load within a day of it happening, and scanning every live raw
-- partition on every dbt build would cost ~9.5 GiB and undo the saving the
-- incremental conversion just bought.

with raw_reciente as (

    select distinct json_value(payload.id_contrato) as id_contrato

    from {{ source('secop_raw', 'contratos') }}
    where ingestion_date >= date_sub(
              current_date(), interval {{ var('dias_reconciliacion', 7) }} day)
      and json_value(payload.fecha_de_firma) is not null

),

faltantes as (

    select r.id_contrato

    from raw_reciente r
    left join {{ ref('stg_contratos') }} s using (id_contrato)
    where s.id_contrato is null

)

select * from faltantes
