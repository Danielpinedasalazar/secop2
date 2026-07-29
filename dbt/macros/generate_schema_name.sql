{#
  Use custom schema names verbatim instead of prefixing them with the target
  schema. Without this, a model with `+schema: secop_marts` would land in
  `secop_staging_secop_marts`.

  The default prefixing behaviour namespaces output per-developer on shared
  warehouses. Our datasets are provisioned by Terraform with per-dataset IAM,
  so we want the literal name.
#}
{% macro generate_schema_name(custom_schema_name, node) -%}
    {%- if custom_schema_name is none -%}
        {{ target.schema }}
    {%- else -%}
        {{ custom_schema_name | trim }}
    {%- endif -%}
{%- endmacro %}