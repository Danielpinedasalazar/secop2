{% macro entidad_sk(nit, nombre) %}
    to_hex(md5(concat({{ nit }}, '|', {{ nombre }})))
{% endmacro %}


{% macro proveedor_sk_desconocido() %}
    to_hex(md5('UNKNOWN_SUPPLIER'))
{% endmacro %}


{% macro proveedor_sk(documento) %}
    coalesce(
        to_hex(md5({{ documento }})),
        {{ proveedor_sk_desconocido() }}
    )
{% endmacro %}