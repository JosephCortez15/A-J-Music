-- =====================================================================
--  A&J MUSIC - Plataforma de streaming de música
--  PARTE 3: DATA WAREHOUSE (OLAP), LIMPIEZA DE DATOS (ETL) Y VISTAS BI
--  Requisito: haber ejecutado antes 01_tablas.sql y 02_funciones_procedimientos.sql
--
--  GUÍA RÁPIDA PARA ENTENDER ESTE SCRIPT:
--  1. ¿Por qué otro esquema (dw)?
--     - "oltp" guarda la operación del día a día (triggers, bloqueos, cobros).
--     - "dw" guarda la historia LIMPIA y resumida para análisis y Power BI.
--
--  2. ¿Cómo está armado? CONSTELACIÓN DE HECHOS (varias tablas de hechos
--     que comparten dimensiones):
--     - DIMENSIONES (dim_*): el contexto (¿quién, qué, cuándo, cómo?).
--       Son 5: dim_tiempo, dim_usuario, dim_plan, dim_artista, dim_metodo_pago.
--     - HECHOS (fact_*): los números que se suman o promedian.
--       Son 3: fact_pagos (recaudación y fallos), fact_regalias (pagos a artistas)
--       y fact_cambios_cuenta (altas y bajas de Premium, para medir el churn).
--
--  3. ¿Qué hace la limpieza de datos (ETL)?
--     Antes de pasar los datos de "oltp" a "dw", sp_ejecutar_etl():
--     - Quita espacios dobles y de los bordes, y pone formato título en nombres.
--     - Pasa los emails a minúsculas y sin espacios.
--     - Deja en los teléfonos solo el '+' y los números.
--     - Reemplaza NULL por textos ('Sin Alerta', 'No Especificado').
--     - Filtra datos inválidos (pagos con monto <= 0).
--     - Usa ON CONFLICT para poder correr el ETL varias veces sin duplicar.
--
--  El script se puede repetir: borra y recrea el esquema dw (el oltp no se toca).
-- =====================================================================

DROP SCHEMA IF EXISTS dw CASCADE;
CREATE SCHEMA dw;
SET search_path TO dw, oltp;


-- =====================================================================
-- 1. FUNCIONES DE LIMPIEZA DE DATOS (se usan dentro del ETL)
-- =====================================================================

-- 1.1 Limpia textos: quita espacios extra y pone la primera letra en mayúscula
--     ('  aNA   fLORES ' -> 'Ana Flores'). Para nombres de personas y planes.
CREATE OR REPLACE FUNCTION dw.fn_limpiar_texto(p_texto VARCHAR)
RETURNS VARCHAR
LANGUAGE plpgsql IMMUTABLE
AS $$
BEGIN
    IF p_texto IS NULL OR TRIM(p_texto) = '' THEN
        RETURN 'No Especificado';
    END IF;
    RETURN INITCAP(REGEXP_REPLACE(TRIM(p_texto), '\s+', ' ', 'g'));
END;
$$;

-- 1.2 Solo quita espacios extra, SIN cambiar mayúsculas.
--     Para nombres artísticos: "Jorge C. y Los Andinos" debe quedar tal cual
--     (INITCAP lo convertiría en "Jorge C. Y Los Andinos").
CREATE OR REPLACE FUNCTION dw.fn_limpiar_espacios(p_texto VARCHAR)
RETURNS VARCHAR
LANGUAGE plpgsql IMMUTABLE
AS $$
BEGIN
    IF p_texto IS NULL OR TRIM(p_texto) = '' THEN
        RETURN 'No Especificado';
    END IF;
    RETURN REGEXP_REPLACE(TRIM(p_texto), '\s+', ' ', 'g');
END;
$$;

-- 1.3 Limpia emails: todo en minúsculas y sin ningún espacio
CREATE OR REPLACE FUNCTION dw.fn_limpiar_email(p_email VARCHAR)
RETURNS VARCHAR
LANGUAGE plpgsql IMMUTABLE
AS $$
BEGIN
    IF p_email IS NULL OR TRIM(p_email) = '' THEN
        RETURN 'sin_correo@ajmusic.bo';
    END IF;
    RETURN LOWER(REGEXP_REPLACE(TRIM(p_email), '\s+', '', 'g'));
END;
$$;

-- 1.4 Limpia teléfonos: deja solo '+' y números ('+591 7-111-2222' -> '+59171112222')
CREATE OR REPLACE FUNCTION dw.fn_limpiar_telefono(p_telefono VARCHAR)
RETURNS VARCHAR
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
    v_limpio VARCHAR;
BEGIN
    IF p_telefono IS NULL THEN
        RETURN 'Sin Telefono';
    END IF;
    v_limpio := REGEXP_REPLACE(p_telefono, '[^0-9+]', '', 'g');
    IF v_limpio = '' THEN
        RETURN 'Sin Telefono';
    END IF;
    RETURN v_limpio;
END;
$$;


-- =====================================================================
-- 2. DIMENSIONES (contexto: ¿quién, qué, cuándo, cómo?)
--    sk_* = clave sustituta (surrogate key) propia del DW.
--    id_*_oltp = el id original, para saber de dónde vino cada fila.
-- =====================================================================

-- 2.1 Tiempo: un calendario CONTINUO (todos los días, aunque no haya ventas),
--     para que Power BI pueda comparar meses y años sin huecos.
CREATE TABLE dw.dim_tiempo (
    sk_tiempo         INT          PRIMARY KEY,   -- formato YYYYMMDD (ej. 20261031)
    fecha             DATE         NOT NULL UNIQUE,
    anio              INT          NOT NULL,
    trimestre         INT          NOT NULL,
    mes               INT          NOT NULL,
    nombre_mes        VARCHAR(20)  NOT NULL,
    dia               INT          NOT NULL,
    es_fin_de_semana  BOOLEAN      NOT NULL
);

-- 2.2 Usuario: datos limpios + país (para el análisis geográfico) + alerta de IP
CREATE TABLE dw.dim_usuario (
    sk_usuario          SERIAL        PRIMARY KEY,
    id_usuario_oltp     INT           NOT NULL UNIQUE,
    nombre_completo     VARCHAR(150)  NOT NULL,
    email               VARCHAR(120)  NOT NULL,
    telefono            VARCHAR(30)   NOT NULL,
    pais                VARCHAR(60)   NOT NULL,
    codigo_pais         VARCHAR(2)    NOT NULL,
    tipo_cuenta_actual  VARCHAR(30)   NOT NULL,
    tiene_alerta_ip     BOOLEAN       NOT NULL,
    motivo_alerta       VARCHAR(150)  NOT NULL,
    fecha_carga         TIMESTAMP     DEFAULT CURRENT_TIMESTAMP
);

-- 2.3 Plan: catálogo de planes con su precio
CREATE TABLE dw.dim_plan (
    sk_plan         SERIAL         PRIMARY KEY,
    id_plan_oltp    INT            NOT NULL UNIQUE,
    nombre_plan     VARCHAR(60)    NOT NULL,
    precio_mensual  DECIMAL(10,2)  NOT NULL
);

-- 2.4 Artista: datos del artista, su banco y su % de regalía vigente
CREATE TABLE dw.dim_artista (
    sk_artista                 SERIAL        PRIMARY KEY,
    id_artista_oltp            INT           NOT NULL UNIQUE,
    nombre_artistico           VARCHAR(120)  NOT NULL,
    titular_cuenta             VARCHAR(150)  NOT NULL,
    banco                      VARCHAR(60)   NOT NULL,
    porcentaje_regalia_actual  DECIMAL(5,2)  NOT NULL
);

-- 2.5 Método de pago: QR, TARJETA, TRANSFERENCIA
CREATE TABLE dw.dim_metodo_pago (
    sk_metodo_pago  SERIAL       PRIMARY KEY,
    metodo_pago     VARCHAR(50)  NOT NULL UNIQUE
);


-- =====================================================================
-- 3. HECHOS (las métricas del negocio)
-- =====================================================================

-- 3.1 Pagos: cada cobro, si fue aprobado o fallido, y cuánto dinero entró
CREATE TABLE dw.fact_pagos (
    sk_pago            SERIAL         PRIMARY KEY,
    id_pago_oltp       INT            NOT NULL UNIQUE,
    sk_tiempo          INT            NOT NULL REFERENCES dw.dim_tiempo(sk_tiempo),
    sk_usuario         INT            NOT NULL REFERENCES dw.dim_usuario(sk_usuario),
    sk_plan            INT            NOT NULL REFERENCES dw.dim_plan(sk_plan),
    sk_metodo_pago     INT            NOT NULL REFERENCES dw.dim_metodo_pago(sk_metodo_pago),
    nro_comprobante    VARCHAR(50)    NOT NULL,
    estado_pago        VARCHAR(20)    NOT NULL,
    monto_pagado_bs    DECIMAL(12,2)  NOT NULL,   -- lo que se intentó cobrar
    monto_efectivo_bs  DECIMAL(12,2)  NOT NULL,   -- lo que entró: 0 si fue Fallido
    es_aprobado        INT            NOT NULL,   -- 1 = Aprobado, 0 = no
    es_fallido         INT            NOT NULL    -- 1 = Fallido, 0 = no
);

-- 3.2 Regalías: cuánto se le debe a cada artista en cada cierre mensual
CREATE TABLE dw.fact_regalias (
    sk_regalia                  SERIAL         PRIMARY KEY,
    id_orden_oltp               INT            NOT NULL UNIQUE,
    sk_tiempo_cierre            INT            NOT NULL REFERENCES dw.dim_tiempo(sk_tiempo),
    sk_artista                  INT            NOT NULL REFERENCES dw.dim_artista(sk_artista),
    porcentaje_aplicado         DECIMAL(5,2)   NOT NULL,
    ingresos_mes_plataforma_bs  DECIMAL(12,2)  NOT NULL,
    suscriptores_activos_mes    INT            NOT NULL,
    monto_regalia_bs            DECIMAL(12,2)  NOT NULL,
    estado_orden                VARCHAR(20)    NOT NULL   -- Pendiente / Pagada / Anulada
);

-- 3.3 Cambios de cuenta: cada alta o baja de Premium (viene de historial_cuenta).
--     Permite medir el CHURN: cuántos suscriptores se pierden por mes.
CREATE TABLE dw.fact_cambios_cuenta (
    sk_cambio         SERIAL        PRIMARY KEY,
    id_historial_oltp INT           NOT NULL UNIQUE,
    sk_tiempo         INT           NOT NULL REFERENCES dw.dim_tiempo(sk_tiempo),
    sk_usuario        INT           NOT NULL REFERENCES dw.dim_usuario(sk_usuario),
    tipo_anterior     VARCHAR(10)   NOT NULL,
    tipo_nuevo        VARCHAR(10)   NOT NULL,
    motivo            VARCHAR(150)  NOT NULL,
    es_baja           INT           NOT NULL,   -- 1 = Premium -> Free
    es_alta           INT           NOT NULL    -- 1 = Free -> Premium
);

-- Bitácora de auditoría: qué cargó el ETL en cada ejecución
CREATE TABLE dw.log_etl (
    id_log                SERIAL PRIMARY KEY,
    fecha_ejecucion       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    proceso               VARCHAR(100),
    registros_procesados  INT,
    observacion           VARCHAR(200)
);


-- =====================================================================
-- 4. PROCEDIMIENTO ETL (EXTRAE de oltp -> LIMPIA -> CARGA en dw)
-- =====================================================================

CREATE OR REPLACE PROCEDURE dw.sp_ejecutar_etl()
LANGUAGE plpgsql
AS $$
DECLARE
    v_filas       INT;
    v_rechazados  INT;
    v_desde       DATE;
    v_hasta       DATE;
BEGIN
    -- 1) Dimensión Tiempo: calendario continuo desde el mes del primer dato
    --    hasta el 31 de diciembre del año del último dato
    SELECT DATE_TRUNC('month', MIN(f))::DATE,
           (DATE_TRUNC('year', MAX(f)) + INTERVAL '1 year - 1 day')::DATE
      INTO v_desde, v_hasta
      FROM (SELECT fecha_pago::DATE AS f FROM oltp.pago
            UNION ALL SELECT periodo FROM oltp.cierre_mensual
            UNION ALL SELECT fecha_cambio::DATE FROM oltp.historial_cuenta) x;

    INSERT INTO dw.dim_tiempo (sk_tiempo, fecha, anio, trimestre, mes, nombre_mes, dia, es_fin_de_semana)
    SELECT TO_CHAR(d, 'YYYYMMDD')::INT,
           d,
           EXTRACT(YEAR FROM d)::INT,
           EXTRACT(QUARTER FROM d)::INT,
           EXTRACT(MONTH FROM d)::INT,
           (ARRAY['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio',
                  'Agosto','Septiembre','Octubre','Noviembre','Diciembre'])[EXTRACT(MONTH FROM d)::INT],
           EXTRACT(DAY FROM d)::INT,
           EXTRACT(ISODOW FROM d) IN (6, 7)
      FROM GENERATE_SERIES(v_desde, v_hasta, INTERVAL '1 day') AS g(d_ts),
           LATERAL (SELECT d_ts::DATE AS d) dd
    ON CONFLICT (sk_tiempo) DO NOTHING;

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    INSERT INTO dw.log_etl (proceso, registros_procesados, observacion)
    VALUES ('Carga dim_tiempo', v_filas, 'Calendario del ' || v_desde || ' al ' || v_hasta);

    -- 2) Dimensión Usuario: limpia nombres, emails y teléfonos; agrega país y alerta
    INSERT INTO dw.dim_usuario (
        id_usuario_oltp, nombre_completo, email, telefono, pais, codigo_pais,
        tipo_cuenta_actual, tiene_alerta_ip, motivo_alerta
    )
    SELECT u.id_usuario,
           dw.fn_limpiar_texto(u.nombre || ' ' || u.apellido),
           dw.fn_limpiar_email(u.email),
           dw.fn_limpiar_telefono(u.telefono),
           COALESCE(pa.nombre, 'No Especificado'),
           COALESCE(pa.codigo_iso, '--'),
           UPPER(TRIM(COALESCE(u.tipo_cuenta, 'FREE'))),
           COALESCE(BOOL_OR(r.alerta), FALSE),
           COALESCE(MAX(r.motivo_alerta), 'Sin Alerta')
      FROM oltp.usuario u
      LEFT JOIN oltp.pais pa                 ON pa.id_pais = u.id_pais
      LEFT JOIN oltp.registro_dispositivo r  ON r.id_usuario = u.id_usuario
     GROUP BY u.id_usuario, pa.nombre, pa.codigo_iso
    ON CONFLICT (id_usuario_oltp) DO UPDATE SET
        nombre_completo    = EXCLUDED.nombre_completo,
        email              = EXCLUDED.email,
        telefono           = EXCLUDED.telefono,
        pais               = EXCLUDED.pais,
        codigo_pais        = EXCLUDED.codigo_pais,
        tipo_cuenta_actual = EXCLUDED.tipo_cuenta_actual,
        tiene_alerta_ip    = EXCLUDED.tiene_alerta_ip,
        motivo_alerta      = EXCLUDED.motivo_alerta,
        fecha_carga        = CURRENT_TIMESTAMP;

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    INSERT INTO dw.log_etl (proceso, registros_procesados, observacion)
    VALUES ('Carga dim_usuario', v_filas, 'Nombres, emails y teléfonos limpiados; país y alertas sin NULL');

    -- 3) Dimensión Plan
    INSERT INTO dw.dim_plan (id_plan_oltp, nombre_plan, precio_mensual)
    SELECT id_plan, dw.fn_limpiar_texto(nombre), precio_mensual
      FROM oltp.plan
    ON CONFLICT (id_plan_oltp) DO UPDATE SET
        nombre_plan    = EXCLUDED.nombre_plan,
        precio_mensual = EXCLUDED.precio_mensual;

    -- 4) Dimensión Artista (nombre artístico sin cambiar mayúsculas, banco en MAYÚSCULAS)
    INSERT INTO dw.dim_artista (
        id_artista_oltp, nombre_artistico, titular_cuenta, banco, porcentaje_regalia_actual
    )
    SELECT a.id_artista,
           dw.fn_limpiar_espacios(a.nombre_artistico),
           dw.fn_limpiar_texto(a.titular_cuenta),
           UPPER(TRIM(COALESCE(a.banco, 'NO ESPECIFICADO'))),
           COALESCE(c.porcentaje_regalia, 0.00)
      FROM oltp.artista a
      LEFT JOIN oltp.contrato c ON c.id_artista = a.id_artista AND c.estado = 'Vigente'
    ON CONFLICT (id_artista_oltp) DO UPDATE SET
        nombre_artistico          = EXCLUDED.nombre_artistico,
        titular_cuenta            = EXCLUDED.titular_cuenta,
        banco                     = EXCLUDED.banco,
        porcentaje_regalia_actual = EXCLUDED.porcentaje_regalia_actual;

    -- 5) Dimensión Método de Pago
    INSERT INTO dw.dim_metodo_pago (metodo_pago)
    SELECT DISTINCT UPPER(TRIM(COALESCE(metodo_pago, 'OTRO')))
      FROM oltp.pago
    ON CONFLICT (metodo_pago) DO NOTHING;

    -- 6) Hechos de Pagos (descarta montos <= 0 y calcula las banderas 1/0)
    SELECT COUNT(*) INTO v_rechazados FROM oltp.pago WHERE monto <= 0 OR monto IS NULL;

    INSERT INTO dw.fact_pagos (
        id_pago_oltp, sk_tiempo, sk_usuario, sk_plan, sk_metodo_pago,
        nro_comprobante, estado_pago, monto_pagado_bs, monto_efectivo_bs,
        es_aprobado, es_fallido
    )
    SELECT p.id_pago,
           TO_CHAR(p.fecha_pago, 'YYYYMMDD')::INT,
           du.sk_usuario,
           dp.sk_plan,
           dm.sk_metodo_pago,
           UPPER(TRIM(COALESCE(p.nro_comprobante, 'SIN-CMP'))),
           dw.fn_limpiar_texto(p.estado),
           p.monto,
           CASE WHEN p.estado = 'Aprobado' THEN p.monto ELSE 0.00 END,
           CASE WHEN p.estado = 'Aprobado' THEN 1 ELSE 0 END,
           CASE WHEN p.estado = 'Fallido'  THEN 1 ELSE 0 END
      FROM oltp.pago p
      JOIN oltp.suscripcion s     ON s.id_suscripcion = p.id_suscripcion
      JOIN dw.dim_usuario du      ON du.id_usuario_oltp = s.id_usuario
      JOIN dw.dim_plan dp         ON dp.id_plan_oltp = s.id_plan
      JOIN dw.dim_metodo_pago dm  ON dm.metodo_pago = UPPER(TRIM(COALESCE(p.metodo_pago, 'OTRO')))
     WHERE p.monto > 0
    ON CONFLICT (id_pago_oltp) DO UPDATE SET
        estado_pago       = EXCLUDED.estado_pago,
        monto_efectivo_bs = EXCLUDED.monto_efectivo_bs,
        es_aprobado       = EXCLUDED.es_aprobado,
        es_fallido        = EXCLUDED.es_fallido;

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    INSERT INTO dw.log_etl (proceso, registros_procesados, observacion)
    VALUES ('Carga fact_pagos', v_filas, 'Pagos cargados. Descartados por monto <= 0: ' || v_rechazados);

    -- 7) Hechos de Regalías
    INSERT INTO dw.fact_regalias (
        id_orden_oltp, sk_tiempo_cierre, sk_artista, porcentaje_aplicado,
        ingresos_mes_plataforma_bs, suscriptores_activos_mes, monto_regalia_bs, estado_orden
    )
    SELECT o.id_orden,
           TO_CHAR(cm.periodo, 'YYYYMMDD')::INT,
           da.sk_artista,
           c.porcentaje_regalia,
           cm.ingresos_totales,
           cm.total_suscriptores_activos,
           o.monto,
           o.estado
      FROM oltp.orden_pago o
      JOIN oltp.cierre_mensual cm ON cm.id_cierre = o.id_cierre
      JOIN oltp.contrato c        ON c.id_contrato = o.id_contrato
      JOIN dw.dim_artista da      ON da.id_artista_oltp = o.id_artista
     WHERE o.monto >= 0
    ON CONFLICT (id_orden_oltp) DO UPDATE SET
        monto_regalia_bs = EXCLUDED.monto_regalia_bs,
        estado_orden     = EXCLUDED.estado_orden;

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    INSERT INTO dw.log_etl (proceso, registros_procesados, observacion)
    VALUES ('Carga fact_regalias', v_filas, 'Órdenes de pago de artistas cargadas');

    -- 8) Hechos de Cambios de Cuenta (para el churn).
    --    La fecha es la del pago que causó el cambio; si no hubo pago, la del cambio.
    INSERT INTO dw.fact_cambios_cuenta (
        id_historial_oltp, sk_tiempo, sk_usuario, tipo_anterior, tipo_nuevo, motivo, es_baja, es_alta
    )
    SELECT h.id_historial,
           TO_CHAR(COALESCE(p.fecha_pago, h.fecha_cambio), 'YYYYMMDD')::INT,
           du.sk_usuario,
           h.tipo_anterior,
           h.tipo_nuevo,
           dw.fn_limpiar_espacios(h.motivo),
           CASE WHEN h.tipo_anterior = 'Premium' AND h.tipo_nuevo = 'Free' THEN 1 ELSE 0 END,
           CASE WHEN h.tipo_anterior = 'Free' AND h.tipo_nuevo = 'Premium' THEN 1 ELSE 0 END
      FROM oltp.historial_cuenta h
      LEFT JOIN oltp.pago p   ON p.id_pago = h.id_pago
      JOIN dw.dim_usuario du  ON du.id_usuario_oltp = h.id_usuario
    ON CONFLICT (id_historial_oltp) DO NOTHING;

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    INSERT INTO dw.log_etl (proceso, registros_procesados, observacion)
    VALUES ('Carga fact_cambios_cuenta', v_filas, 'Altas y bajas de Premium cargadas');

    RAISE NOTICE 'ETL finalizado: datos limpios y cargados en el esquema dw.';
END;
$$;


-- =====================================================================
-- 5. VISTAS OLAP / KPIs (listas para consultar o conectar a Power BI)
-- =====================================================================

-- 5.1 Cubo de Pagos: la tabla de hechos con sus 4 dimensiones ya unidas
CREATE OR REPLACE VIEW dw.v_bi_cubo_pagos AS
SELECT fp.sk_pago,
       t.fecha, t.anio, t.trimestre, t.mes, t.nombre_mes,
       u.nombre_completo     AS usuario,
       u.pais,
       u.tipo_cuenta_actual,
       u.tiene_alerta_ip,
       p.nombre_plan         AS plan,
       mp.metodo_pago,
       fp.estado_pago,
       fp.monto_pagado_bs    AS monto_intentado_bs,
       fp.monto_efectivo_bs  AS ingreso_real_bs,
       fp.es_aprobado,
       fp.es_fallido
  FROM dw.fact_pagos fp
  JOIN dw.dim_tiempo t        ON t.sk_tiempo = fp.sk_tiempo
  JOIN dw.dim_usuario u       ON u.sk_usuario = fp.sk_usuario
  JOIN dw.dim_plan p          ON p.sk_plan = fp.sk_plan
  JOIN dw.dim_metodo_pago mp  ON mp.sk_metodo_pago = fp.sk_metodo_pago;

-- 5.2 Rentabilidad mensual: ingresos vs regalías vs utilidad neta
CREATE OR REPLACE VIEW dw.v_kpi_rentabilidad_mensual AS
SELECT t.anio,
       t.mes,
       t.nombre_mes,
       MAX(fr.suscriptores_activos_mes)    AS suscriptores_que_pagaron,
       MAX(fr.ingresos_mes_plataforma_bs)  AS ingresos_brutos_bs,
       SUM(fr.monto_regalia_bs)            AS total_regalias_artistas_bs,
       MAX(fr.ingresos_mes_plataforma_bs) - SUM(fr.monto_regalia_bs) AS utilidad_neta_ajmusic_bs,
       ROUND(100.0 * (MAX(fr.ingresos_mes_plataforma_bs) - SUM(fr.monto_regalia_bs))
             / NULLIF(MAX(fr.ingresos_mes_plataforma_bs), 0), 2) AS margen_ganancia_pct
  FROM dw.fact_regalias fr
  JOIN dw.dim_tiempo t ON t.sk_tiempo = fr.sk_tiempo_cierre
 GROUP BY t.anio, t.mes, t.nombre_mes;

-- 5.3 Riesgo de cuentas: usuarios con alerta de IP vs dinero que aportan
CREATE OR REPLACE VIEW dw.v_kpi_riesgo_cuentas AS
SELECT u.tipo_cuenta_actual,
       u.tiene_alerta_ip,
       u.motivo_alerta,
       COUNT(DISTINCT u.sk_usuario)            AS total_usuarios,
       COALESCE(SUM(fp.es_aprobado), 0)        AS pagos_aprobados,
       COALESCE(SUM(fp.es_fallido), 0)         AS pagos_fallidos,
       COALESCE(SUM(fp.monto_efectivo_bs), 0)  AS ingresos_aportados_bs
  FROM dw.dim_usuario u
  LEFT JOIN dw.fact_pagos fp ON fp.sk_usuario = u.sk_usuario
 GROUP BY u.tipo_cuenta_actual, u.tiene_alerta_ip, u.motivo_alerta;

-- 5.4 CHURN mensual: de los suscriptores que pagaron, cuántos bajaron a Free
CREATE OR REPLACE VIEW dw.v_kpi_churn_mensual AS
WITH pagantes AS (
    SELECT t.anio, t.mes, t.nombre_mes, COUNT(DISTINCT fp.sk_usuario) AS suscriptores
      FROM dw.fact_pagos fp
      JOIN dw.dim_tiempo t ON t.sk_tiempo = fp.sk_tiempo
     WHERE fp.es_aprobado = 1
     GROUP BY t.anio, t.mes, t.nombre_mes
), bajas AS (
    SELECT t.anio, t.mes, SUM(fc.es_baja) AS bajas
      FROM dw.fact_cambios_cuenta fc
      JOIN dw.dim_tiempo t ON t.sk_tiempo = fc.sk_tiempo
     GROUP BY t.anio, t.mes
)
SELECT pg.anio,
       pg.mes,
       pg.nombre_mes,
       pg.suscriptores               AS suscriptores_que_pagaron,
       COALESCE(b.bajas, 0)          AS bajas_a_free,
       ROUND(100.0 * COALESCE(b.bajas, 0) / NULLIF(pg.suscriptores, 0), 2) AS churn_pct
  FROM pagantes pg
  LEFT JOIN bajas b ON b.anio = pg.anio AND b.mes = pg.mes;

-- 5.5 Geografía: usuarios e ingresos por país
CREATE OR REPLACE VIEW dw.v_kpi_ingresos_por_pais AS
SELECT u.pais,
       u.codigo_pais,
       COUNT(DISTINCT u.sk_usuario)            AS usuarios,
       COUNT(DISTINCT fp.sk_usuario) FILTER (WHERE fp.es_aprobado = 1) AS usuarios_que_pagan,
       COALESCE(SUM(fp.monto_efectivo_bs), 0)  AS ingresos_bs
  FROM dw.dim_usuario u
  LEFT JOIN dw.fact_pagos fp ON fp.sk_usuario = u.sk_usuario
 GROUP BY u.pais, u.codigo_pais;

-- 5.6 Métodos de pago: cuál falla más (para decidir qué método promover)
CREATE OR REPLACE VIEW dw.v_kpi_metodos_pago AS
SELECT mp.metodo_pago,
       COUNT(*)                      AS intentos,
       SUM(fp.es_aprobado)           AS aprobados,
       SUM(fp.es_fallido)            AS fallidos,
       ROUND(100.0 * SUM(fp.es_fallido) / COUNT(*), 2) AS tasa_fallo_pct,
       SUM(fp.monto_efectivo_bs)     AS ingresos_bs
  FROM dw.fact_pagos fp
  JOIN dw.dim_metodo_pago mp ON mp.sk_metodo_pago = fp.sk_metodo_pago
 GROUP BY mp.metodo_pago;


-- =====================================================================
-- 6. DEMOSTRACIÓN EN VIVO (ejecutar paso a paso, en orden)
--    Requisito: haber ejecutado la demostración del archivo 02
--    (para que existan el pago fallido, el cierre de octubre, etc.)
-- =====================================================================

-- PASO 1. Las funciones de limpieza con textos desordenados
SELECT dw.fn_limpiar_texto('  aNA   fLORES  ')         AS texto_limpio,      -- Ana Flores
       dw.fn_limpiar_espacios('  Jorge C.  y Los Andinos ') AS artistico,    -- Jorge C. y Los Andinos
       dw.fn_limpiar_email('  MARCO.Mamani@Mail.com ')  AS email_limpio,      -- marco.mamani@mail.com
       dw.fn_limpiar_telefono('+591 (745) - 67890')     AS telefono_limpio;   -- +59174567890

-- PASO 2. Un usuario se registra con datos "sucios" en el sistema OLTP
CALL oltp.sp_registrar_usuario('  rOSA   ', 'quispe  ', '  ROSA.Quispe@Mail.COM ', 'hash_009', 1,
                               '+591 7-111-2222', '200.87.50.9', 'huella_rosa_cel', 'Android');
SELECT nombre, apellido, email, telefono FROM oltp.usuario WHERE apellido LIKE 'quispe%';

-- PASO 3. Ejecutar el ETL: extrae de oltp, limpia y carga el Data Warehouse
CALL dw.sp_ejecutar_etl();
SELECT * FROM dw.log_etl;

-- PASO 4. Rosa ya llega limpia al DW: "Rosa Quispe", "rosa.quispe@mail.com", "+59171112222"
SELECT nombre_completo, email, telefono, pais FROM dw.dim_usuario ORDER BY id_usuario_oltp;

-- PASO 5. Las tablas de hechos
SELECT * FROM dw.fact_pagos;
SELECT * FROM dw.fact_regalias;
SELECT * FROM dw.fact_cambios_cuenta;

-- PASO 6. Los KPIs de negocio
SELECT * FROM dw.v_kpi_rentabilidad_mensual;
SELECT * FROM dw.v_kpi_churn_mensual;
SELECT * FROM dw.v_kpi_ingresos_por_pais;
SELECT * FROM dw.v_kpi_metodos_pago;
SELECT * FROM dw.v_kpi_riesgo_cuentas;
SELECT * FROM dw.v_bi_cubo_pagos;

-- PASO 7. Correr el ETL otra vez NO duplica nada (gracias a ON CONFLICT)
CALL dw.sp_ejecutar_etl();
SELECT COUNT(*) AS pagos_en_dw FROM dw.fact_pagos;   -- sigue en 4


-- =====================================================================
-- 7. ETL NOCTURNO AUTOMÁTICO (opcional)
-- =====================================================================
-- Con la extensión pg_cron (si el servidor la tiene instalada):
--   CREATE EXTENSION IF NOT EXISTS pg_cron;
--   SELECT cron.schedule('etl_nocturno', '0 2 * * *', 'CALL dw.sp_ejecutar_etl()');
--   -> todos los días a las 02:00
-- Sin pg_cron, en Windows: Programador de tareas que ejecute cada noche
--   psql -U postgres -d "A&J Music" -c "CALL dw.sp_ejecutar_etl();"
