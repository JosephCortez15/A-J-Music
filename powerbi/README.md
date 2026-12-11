# Power BI – Tablero de A&J Music

`tablero_vista_previa.png` es el diseño del tablero, dibujado con los datos reales de la capa oro. En Power BI se arma con los mismos datos así:

1. **Obtener datos → Base de datos PostgreSQL.**
   - Local: servidor `localhost`, base `ajmusic`.
   - Nube (Neon): servidor = el host de la cadena de Neon (`ep-xxxx.aws.neon.tech`), base `ajmusic`, modo **Importar**; usuario y clave de Neon.
2. Marcar las vistas `oro.v_bi_cubo_pagos`, `oro.v_kpi_rentabilidad_mensual`, `oro.v_kpi_churn_mensual`, `oro.v_kpi_ingresos_por_pais` y `oro.v_kpi_metodos_pago` → **Cargar**.
3. **Obtener datos → Texto/CSV** → `generos_rentables.csv` (sale de MongoDB con `npm run powerbi`).
4. Pegar las medidas de `medidas_dax.txt` (Inicio → Nueva medida).
5. Objetos visuales (mismo orden que la vista previa):
   - 5 **tarjetas**: Ingresos (Bs), Regalías (Bs), Margen %, Churn %, Tasa de fallo % (filtrada a TARJETA).
   - **Barras** de `ingreso_real_bs` por `plan` (v_bi_cubo_pagos).
   - **Barras** de `ingreso_atribuido_bs` por `familia` (generos_rentables).
   - **Barras agrupadas** de `usuarios` y `usuarios_que_pagan` por `pais`.
   - **Barras apiladas** de `aprobados` y `fallidos` por `metodo_pago`.
   - **Segmentación** por `nombre_mes` (v_bi_cubo_pagos).
6. Guardar como `powerbi/ajmusic.pbix` y subirlo al repositorio.

Si Power BI pide un controlador para PostgreSQL, instalar **Npgsql** y reiniciar Power BI.
