{% macro ventana_ingesta(dias_solape) %}
  {#-
    Returns a DATE literal for the incremental source filter, resolved at
    COMPILE time by querying the model's own table.

    Three ways to write this filter. Only one is both cheap and safe.

    1. `where ingestion_date >= (select max(ingestion_date) from {{ this }})`
       Satisfies require_partition_filter, but BigQuery cannot prune on a value
       it does not know until execution. Every run scans all 9.5 GiB of raw,
       which is the cost the incremental conversion exists to avoid.

    2. `where ingestion_date >= date_sub(current_date(), interval N day)`
       Prunes correctly -- current_date() is constant at plan time -- but it
       assumes the pipeline ran. It has not: raw carries partitions for
       2026-07-27, 07-28, 08-03, 08-04 and 08-05. Five days with no load,
       because the schedule fires whether or not the laptop is on. A static
       window silently skips whatever it did not cover, and once that raw
       partition hits its 90-day expiry the skipped rows are gone for good.
       Cheap and wrong.

    3. This. Resolve max(ingestion_date) from staging at compile time and
       inline it as a literal. A literal is a constant, so the partitions
       prune; the anchor is what staging actually holds, so nothing can be
       skipped. A long outage does not lose data, it just makes the next run
       scan more partitions -- the cost degrades, the correctness does not.

    `dias_solape` re-reads the last few days on top of that anchor, so a run
    that died midway through loading a partition is picked up rather than
    stepped over. Overlap is free: the merge is idempotent.
  -#}

  {%- if not execute -%}
    {#- Parse phase: no warehouse, no answer needed. -#}
    {{ return("1900-01-01") }}
  {%- endif -%}

  {%- set consulta -%}
    select date_sub(max(ingestion_date), interval {{ dias_solape }} day) as desde
    from {{ this }}
  {%- endset -%}

  {%- set resultado = run_query(consulta) -%}
  {%- set desde = resultado.columns[0].values()[0] -%}

  {%- if desde is none -%}
    {#- Empty table. Fall through to the whole history rather than to an empty
        window: loading too much is recoverable, loading nothing is not. -#}
    {{ return("1900-01-01") }}
  {%- endif -%}

  {{ return(desde | string) }}
{% endmacro %}
