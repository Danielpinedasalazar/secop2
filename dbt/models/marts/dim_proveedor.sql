{{ config(materialized='table') }}

-- No partition or cluster: same reasoning as dim_entidad. ~1.2M rows but no
-- date column to partition on, and the whole table stays under a few hundred MB.

with proveedores as (

    select
        documento_proveedor,
        tipo_doc_proveedor,
        proveedor_adjudicado,
        count(*) as contratos

    from {{ ref('stg_contratos') }}
    where documento_proveedor is not null
    group by 1, 2, 3

    -- Grouped on all three, not just the ID, because 99.82% of IDs have one
    -- name — but the 0.18% that don't need every (id, tipo, name) combo
    -- counted separately so the next step can rank them.

),

ranked as (

    select
        documento_proveedor,
        tipo_doc_proveedor,
        proveedor_adjudicado,
        row_number() over (
            partition by documento_proveedor
            order by contratos desc, proveedor_adjudicado
        ) as rn,
        count(distinct proveedor_adjudicado) over (partition by documento_proveedor) as nombres_por_documento,
        sum(contratos) over (partition by documento_proveedor) as contratos_totales

    from proveedores

    -- rn = 1 picks the (tipo, name) combo with the most contracts per ID.
    -- Where an ID has only one name, rn = 1 is that name, trivially.
    -- Picking tipo_doc_proveedor from the SAME row as the winning name keeps
    -- them consistent, even though tipo was never verified to be constant
    -- per ID the way departamento was verified for dim_entidad — this is a
    -- deliberate compromise, not a checked fact.

),

real_suppliers as (

    select
        {{ proveedor_sk('documento_proveedor') }} as proveedor_sk,
        documento_proveedor,
        tipo_doc_proveedor,
        proveedor_adjudicado    as proveedor_display,
        nombres_por_documento,
        contratos_totales       as contratos

    from ranked
    where rn = 1

),

unknown as (

    -- The unknown member. One fixed row for the 15,385 contracts that had
    -- a placeholder ID nulled in staging. Without this row, joining fct to
    -- dim on proveedor_sk would silently drop those contracts, because NULL
    -- never matches anything in a join.
    select
        {{ proveedor_sk_desconocido() }} as proveedor_sk,
        cast(null as string)  as documento_proveedor,
        cast(null as string)  as tipo_doc_proveedor,
        'Unknown Supplier'    as proveedor_display,
        0 as nombres_por_documento,
        (select count(*) from {{ ref('stg_contratos') }} where documento_proveedor is null) as contratos

)

select * from real_suppliers
union all
select * from unknown