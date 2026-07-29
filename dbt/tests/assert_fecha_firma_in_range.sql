-- fecha_de_firma is the partition column. BigQuery rejects partition values
-- outside 1960-2159, and five other date columns in this source contain
-- year 19 and year 8201. If a bad value ever reaches this column the next
-- full refresh fails at load time rather than here, so catch it here.

select
    id_contrato,
    fecha_de_firma
from {{ ref('stg_contratos') }}
where fecha_de_firma < '2010-01-01'
   or fecha_de_firma > date_add(current_date(), interval 1 year)