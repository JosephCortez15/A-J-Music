-- =====================================================================
--  A&J MUSIC - Plataforma de streaming de música
--  PARTE 3: DATA WAREHOUSE CON ARQUITECTURA MEDALLÓN (BRONCE, PLATA, ORO)
--  Requisito: haber ejecutado antes 01_tablas.sql y 02_funciones_procedimientos.sql
--
--  GUÍA RÁPIDA:
--    oltp  ──►  BRONCE  ──►  PLATA  ──►  ORO  ──►  Power BI / página web
--               (crudo)      (limpio)    (negocio)
--
--  1. BRONCE: copia EXACTA de 11 tablas del sistema, con la fecha de extracción.
--     Si algo sale mal después, se rehace todo desde aquí sin volver a leer oltp.
--  2. PLATA: los mismos datos LIMPIOS (nombres, emails, teléfonos), sin vacíos,
--     sin montos inválidos y con datos unidos (usuario + alerta, artista + %).
--  3. ORO: el modelo para el negocio, una CONSTELACIÓN DE HECHOS:
--     - 5 dimensiones: dim_tiempo, dim_usuario, dim_plan, dim_artista, dim_metodo_pago
--     - 3 hechos: fact_pagos, fact_regalias, fact_cambios_cuenta
--     - 6 vistas KPI listas para Power BI
--
--  Todo se ejecuta con UN comando:  CALL oro.sp_ejecutar_etl();
--  El script se puede repetir: borra y recrea bronce, plata y oro (oltp no se toca).
-- =====================================================================

DROP SCHEMA IF EXISTS oro    CASCADE;
DROP SCHEMA IF EXISTS plata  CASCADE;
DROP SCHEMA IF EXISTS bronce CASCADE;
DROP SCHEMA IF EXISTS dw     CASCADE;   -- versión anterior (un solo esquema), ya no se usa

CREATE SCHEMA bronce;
CREATE SCHEMA plata;
CREATE SCHEMA oro;


-- =====================================================================
-- 1. CAPA BRONCE: copia cruda de oltp
-- =====================================================================
-- "CREATE TABLE ... AS SELECT ... WITH NO DATA" crea la tabla con las mismas
-- columnas que la original (más fecha_extraccion) pero vacía.

CREATE TABLE bronce.pais                 AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.pais                 WITH NO DATA;
CREATE TABLE bronce.usuario              AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.usuario              WITH NO DATA;
CREATE TABLE bronce.registro_dispositivo AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.registro_dispositivo WITH NO DATA;
CREATE TABLE bronce.artista              AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.artista              WITH NO DATA;
CREATE TABLE bronce.plan                 AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.plan                 WITH NO DATA;
CREATE TABLE bronce.suscripcion          AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.suscripcion          WITH NO DATA;
CREATE TABLE bronce.pago                 AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.pago                 WITH NO DATA;
CREATE TABLE bronce.historial_cuenta     AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.historial_cuenta     WITH NO DATA;
CREATE TABLE bronce.contrato             AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.contrato             WITH NO DATA;
CREATE TABLE bronce.cierre_mensual       AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.cierre_mensual       WITH NO DATA;
CREATE TABLE bronce.orden_pago           AS SELECT *, CURRENT_TIMESTAMP AS fecha_extraccion FROM oltp.orden_pago           WITH NO DATA;

-- Carga de bronce: vacía y vuelve a copiar todo, tal cual (sin limpiar nada)
CREATE OR REPLACE PROCEDURE bronce.sp_cargar_bronce()
LANGUAGE plpgsql
AS $$
BEGIN
    TRUNCATE bronce.pais, bronce.usuario, bronce.registro_dispositivo, bronce.artista,
             bronce.plan, bronce.suscripcion, bronce.pago, bronce.historial_cuenta,
             bronce.contrato, bronce.cierre_mensual, bronce.orden_pago;

    INSERT INTO bronce.pais                 SELECT *, CURRENT_TIMESTAMP FROM oltp.pais;
    INSERT INTO bronce.usuario              SELECT *, CURRENT_TIMESTAMP FROM oltp.usuario;
    INSERT INTO bronce.registro_dispositivo SELECT *, CURRENT_TIMESTAMP FROM oltp.registro_dispositivo;
    INSERT INTO bronce.artista              SELECT *, CURRENT_TIMESTAMP FROM oltp.artista;
    INSERT INTO bronce.plan                 SELECT *, CURRENT_TIMESTAMP FROM oltp.plan;
    INSERT INTO bronce.suscripcion          SELECT *, CURRENT_TIMESTAMP FROM oltp.suscripcion;
    INSERT INTO bronce.pago                 SELECT *, CURRENT_TIMESTAMP FROM oltp.pago;
    INSERT INTO bronce.historial_cuenta     SELECT *, CURRENT_TIMESTAMP FROM oltp.historial_cuenta;
    INSERT INTO bronce.contrato             SELECT *, CURRENT_TIMESTAMP FROM oltp.contrato;
    INSERT INTO bronce.cierre_mensual       SELECT *, CURRENT_TIMESTAMP FROM oltp.cierre_mensual;
    INSERT INTO bronce.orden_pago           SELECT *, CURRENT_TIMESTAMP FROM oltp.orden_pago;
END;
$$;


-- =====================================================================
-- 2. CAPA PLATA: datos limpios y uniformes
-- =====================================================================

-- 2.1 Funciones de limpieza ------------------------------------------

-- Texto: quita espacios extra y pone formato título ('  aNA   fLORES ' -> 'Ana Flores')
CREATE OR REPLACE FUNCTION plata.fn_limpiar_texto(p_texto VARCHAR)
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

-- Solo espacios, SIN cambiar mayúsculas (nombres artísticos: "Jorge C. y Los Andinos")
CREATE OR REPLACE FUNCTION plata.fn_limpiar_espacios(p_texto VARCHAR)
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

-- Email: todo en minúsculas y sin espacios
CREATE OR REPLACE FUNCTION plata.fn_limpiar_email(p_email VARCHAR)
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

-- Teléfono: solo '+' y números ('+591 7-111-2222' -> '+59171112222')
CREATE OR REPLACE FUNCTION plata.fn_limpiar_telefono(p_telefono VARCHAR)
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

-- 2.2 Tablas limpias ---------------------------------------------------

CREATE TABLE plata.pais (
    id_pais     INT PRIMARY KEY,
    nombre      VARCHAR(60) NOT NULL,
    codigo_iso  VARCHAR(2)  NOT NULL
);

CREATE TABLE plata.usuario (
    id_usuario       INT PRIMARY KEY,
    nombre_completo  VARCHAR(150) NOT NULL,
    email            VARCHAR(120) NOT NULL,
    telefono         VARCHAR(30)  NOT NULL,
    id_pais          INT          NOT NULL,
    tipo_cuenta      VARCHAR(30)  NOT NULL,
    tiene_alerta_ip  BOOLEAN      NOT NULL,   -- unido desde registro_dispositivo
    motivo_alerta    VARCHAR(150) NOT NULL
);

CREATE TABLE plata.plan (
    id_plan         INT PRIMARY KEY,
    nombre          VARCHAR(60)   NOT NULL,
    precio_mensual  DECIMAL(10,2) NOT NULL
);

CREATE TABLE plata.pago (
    id_pago          INT PRIMARY KEY,
    id_usuario       INT           NOT NULL,   -- unido desde suscripcion
    id_plan          INT           NOT NULL,
    nro_comprobante  VARCHAR(50)   NOT NULL,
    fecha_pago       TIMESTAMP     NOT NULL,
    monto            DECIMAL(10,2) NOT NULL,
    metodo_pago      VARCHAR(50)   NOT NULL,
    estado           VARCHAR(20)   NOT NULL
);

CREATE TABLE plata.artista (
    id_artista          INT PRIMARY KEY,
    nombre_artistico    VARCHAR(120) NOT NULL,
    titular_cuenta      VARCHAR(150) NOT NULL,
    banco               VARCHAR(60)  NOT NULL,
    porcentaje_vigente  DECIMAL(5,2) NOT NULL  -- unido desde el contrato vigente
);

CREATE TABLE plata.orden_pago (
    id_orden              INT PRIMARY KEY,
    id_artista            INT           NOT NULL,
    periodo               DATE          NOT NULL,   -- unido desde cierre_mensual
    ingresos_mes          DECIMAL(12,2) NOT NULL,
    suscriptores_activos  INT           NOT NULL,
    porcentaje_aplicado   DECIMAL(5,2)  NOT NULL,   -- unido desde contrato
    monto                 DECIMAL(12,2) NOT NULL,
    estado                VARCHAR(20)   NOT NULL
);

CREATE TABLE plata.cambio_cuenta (
    id_historial   INT PRIMARY KEY,
    id_usuario     INT          NOT NULL,
    fecha          TIMESTAMP    NOT NULL,   -- la del pago que lo causó, o la del cambio
    tipo_anterior  VARCHAR(10)  NOT NULL,
    tipo_nuevo     VARCHAR(10)  NOT NULL,
    motivo         VARCHAR(150) NOT NULL
);

-- 2.3 Carga de plata: lee de BRONCE (nunca de oltp) y limpia ------------
CREATE OR REPLACE PROCEDURE plata.sp_cargar_plata()
LANGUAGE plpgsql
AS $$
BEGIN
    TRUNCATE plata.pais, plata.usuario, plata.plan, plata.pago,
             plata.artista, plata.orden_pago, plata.cambio_cuenta;

    INSERT INTO plata.pais (id_pais, nombre, codigo_iso)
    SELECT id_pais, plata.fn_limpiar_texto(nombre), UPPER(TRIM(codigo_iso))
      FROM bronce.pais;

    -- Usuario: nombre, email y teléfono limpios + alerta de IP sin NULL
    INSERT INTO plata.usuario
    SELECT u.id_usuario,
           plata.fn_limpiar_texto(u.nombre || ' ' || u.apellido),
           plata.fn_limpiar_email(u.email),
           plata.fn_limpiar_telefono(u.telefono),
           COALESCE(u.id_pais, 0),
           UPPER(TRIM(COALESCE(u.tipo_cuenta, 'FREE'))),
           COALESCE(BOOL_OR(r.alerta), FALSE),
           COALESCE(MAX(r.motivo_alerta), 'Sin Alerta')
      FROM bronce.usuario u
      LEFT JOIN bronce.registro_dispositivo r ON r.id_usuario = u.id_usuario
     GROUP BY u.id_usuario, u.nombre, u.apellido, u.email, u.telefono, u.id_pais, u.tipo_cuenta;

    INSERT INTO plata.plan
    SELECT id_plan, plata.fn_limpiar_texto(nombre), precio_mensual
      FROM bronce.plan;

    -- Pago: se une con la suscripción para saber usuario y plan; montos <= 0 se descartan
    INSERT INTO plata.pago
    SELECT p.id_pago, s.id_usuario, s.id_plan,
           UPPER(TRIM(COALESCE(p.nro_comprobante, 'SIN-CMP'))),
           p.fecha_pago,
           p.monto,
           UPPER(TRIM(COALESCE(p.metodo_pago, 'OTRO'))),
           plata.fn_limpiar_texto(p.estado)
      FROM bronce.pago p
      JOIN bronce.suscripcion s ON s.id_suscripcion = p.id_suscripcion
     WHERE p.monto > 0;

    -- Artista: nombre artístico sin cambiar mayúsculas + % del contrato vigente
    INSERT INTO plata.artista
    SELECT a.id_artista,
           plata.fn_limpiar_espacios(a.nombre_artistico),
           plata.fn_limpiar_texto(a.titular_cuenta),
           UPPER(TRIM(COALESCE(a.banco, 'NO ESPECIFICADO'))),
           COALESCE(c.porcentaje_regalia, 0.00)
      FROM bronce.artista a
      LEFT JOIN bronce.contrato c ON c.id_artista = a.id_artista AND c.estado = 'Vigente';

    -- Orden de pago: se une con su cierre (periodo, ingresos) y su contrato (%)
    INSERT INTO plata.orden_pago
    SELECT o.id_orden, o.id_artista, cm.periodo, cm.ingresos_totales,
           cm.total_suscriptores_activos, c.porcentaje_regalia, o.monto, o.estado
      FROM bronce.orden_pago o
      JOIN bronce.cierre_mensual cm ON cm.id_cierre = o.id_cierre
      JOIN bronce.contrato c        ON c.id_contrato = o.id_contrato
     WHERE o.monto >= 0;

    -- Cambio de cuenta: la fecha es la del pago que lo causó (si hubo)
    INSERT INTO plata.cambio_cuenta
    SELECT h.id_historial, h.id_usuario,
           COALESCE(p.fecha_pago, h.fecha_cambio),
           h.tipo_anterior, h.tipo_nuevo,
           plata.fn_limpiar_espacios(h.motivo)
      FROM bronce.historial_cuenta h
      LEFT JOIN bronce.pago p ON p.id_pago = h.id_pago;
END;
$$;


-- =====================================================================
-- 3. CAPA ORO: modelo de negocio (constelación de hechos)
--    sk_* = clave sustituta propia del DW · id_*_oltp = id original
-- =====================================================================

-- 3.1 Dimensiones ------------------------------------------------------

-- Tiempo: calendario CONTINUO (todos los días, aunque no haya ventas)
CREATE TABLE oro.dim_tiempo (
    sk_tiempo         INT          PRIMARY KEY,   -- formato YYYYMMDD (ej. 20261031)
    fecha             DATE         NOT NULL UNIQUE,
    anio              INT          NOT NULL,
    trimestre         INT          NOT NULL,
    mes               INT          NOT NULL,
    nombre_mes        VARCHAR(20)  NOT NULL,
    dia               INT          NOT NULL,
    es_fin_de_semana  BOOLEAN      NOT NULL
);

CREATE TABLE oro.dim_usuario (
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

CREATE TABLE oro.dim_plan (
    sk_plan         SERIAL         PRIMARY KEY,
    id_plan_oltp    INT            NOT NULL UNIQUE,
    nombre_plan     VARCHAR(60)    NOT NULL,
    precio_mensual  DECIMAL(10,2)  NOT NULL
);

CREATE TABLE oro.dim_artista (
    sk_artista                 SERIAL        PRIMARY KEY,
    id_artista_oltp            INT           NOT NULL UNIQUE,
    nombre_artistico           VARCHAR(120)  NOT NULL,
    titular_cuenta             VARCHAR(150)  NOT NULL,
    banco                      VARCHAR(60)   NOT NULL,
    porcentaje_regalia_actual  DECIMAL(5,2)  NOT NULL
);

CREATE TABLE oro.dim_metodo_pago (
    sk_metodo_pago  SERIAL       PRIMARY KEY,
    metodo_pago     VARCHAR(50)  NOT NULL UNIQUE
);

-- 3.2 Hechos -------------------------------------------------------------

-- Pagos: cada cobro, aprobado o fallido, y cuánto dinero entró
CREATE TABLE oro.fact_pagos (
    sk_pago            SERIAL         PRIMARY KEY,
    id_pago_oltp       INT            NOT NULL UNIQUE,
    sk_tiempo          INT            NOT NULL REFERENCES oro.dim_tiempo(sk_tiempo),
    sk_usuario         INT            NOT NULL REFERENCES oro.dim_usuario(sk_usuario),
    sk_plan            INT            NOT NULL REFERENCES oro.dim_plan(sk_plan),
    sk_metodo_pago     INT            NOT NULL REFERENCES oro.dim_metodo_pago(sk_metodo_pago),
    nro_comprobante    VARCHAR(50)    NOT NULL,
    estado_pago        VARCHAR(20)    NOT NULL,
    monto_pagado_bs    DECIMAL(12,2)  NOT NULL,   -- lo que se intentó cobrar
    monto_efectivo_bs  DECIMAL(12,2)  NOT NULL,   -- lo que entró: 0 si fue Fallido
    es_aprobado        INT            NOT NULL,   -- 1 = Aprobado
    es_fallido         INT            NOT NULL    -- 1 = Fallido
);

-- Regalías: cuánto se le debe a cada artista en cada cierre mensual
CREATE TABLE oro.fact_regalias (
    sk_regalia                  SERIAL         PRIMARY KEY,
    id_orden_oltp               INT            NOT NULL UNIQUE,
    sk_tiempo_cierre            INT            NOT NULL REFERENCES oro.dim_tiempo(sk_tiempo),
    sk_artista                  INT            NOT NULL REFERENCES oro.dim_artista(sk_artista),
    porcentaje_aplicado         DECIMAL(5,2)   NOT NULL,
    ingresos_mes_plataforma_bs  DECIMAL(12,2)  NOT NULL,
    suscriptores_activos_mes    INT            NOT NULL,
    monto_regalia_bs            DECIMAL(12,2)  NOT NULL,
    estado_orden                VARCHAR(20)    NOT NULL
);

-- Cambios de cuenta: cada alta o baja de Premium (para medir el CHURN)
CREATE TABLE oro.fact_cambios_cuenta (
    sk_cambio          SERIAL        PRIMARY KEY,
    id_historial_oltp  INT           NOT NULL UNIQUE,
    sk_tiempo          INT           NOT NULL REFERENCES oro.dim_tiempo(sk_tiempo),
    sk_usuario         INT           NOT NULL REFERENCES oro.dim_usuario(sk_usuario),
    tipo_anterior      VARCHAR(10)   NOT NULL,
    tipo_nuevo         VARCHAR(10)   NOT NULL,
    motivo             VARCHAR(150)  NOT NULL,
    es_baja            INT           NOT NULL,   -- 1 = Premium -> Free
    es_alta            INT           NOT NULL    -- 1 = Free -> Premium
);

-- Bitácora: qué cargó cada capa en cada ejecución
CREATE TABLE oro.log_etl (
    id_log                SERIAL        PRIMARY KEY,
    fecha_ejecucion       TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
    capa                  VARCHAR(10)   NOT NULL,   -- BRONCE, PLATA u ORO
    proceso               VARCHAR(100)  NOT NULL,
    registros_procesados  INT,
    observacion           VARCHAR(200)
);

-- 3.3 Carga de oro: lee de PLATA y arma dimensiones y hechos -----------
--     ON CONFLICT: si una fila ya existe se actualiza, nunca se duplica.
CREATE OR REPLACE PROCEDURE oro.sp_cargar_oro()
LANGUAGE plpgsql
AS $$
DECLARE
    v_filas  INT;
    v_desde  DATE;
    v_hasta  DATE;
BEGIN
    -- Tiempo: desde el mes del primer dato hasta fin del año del último
    SELECT DATE_TRUNC('month', MIN(f))::DATE,
           (DATE_TRUNC('year', MAX(f)) + INTERVAL '1 year - 1 day')::DATE
      INTO v_desde, v_hasta
      FROM (SELECT fecha_pago::DATE AS f FROM plata.pago
            UNION ALL SELECT periodo FROM plata.orden_pago
            UNION ALL SELECT fecha::DATE FROM plata.cambio_cuenta) x;

    INSERT INTO oro.dim_tiempo
    SELECT TO_CHAR(d, 'YYYYMMDD')::INT, d,
           EXTRACT(YEAR FROM d)::INT, EXTRACT(QUARTER FROM d)::INT, EXTRACT(MONTH FROM d)::INT,
           (ARRAY['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio',
                  'Agosto','Septiembre','Octubre','Noviembre','Diciembre'])[EXTRACT(MONTH FROM d)::INT],
           EXTRACT(DAY FROM d)::INT,
           EXTRACT(ISODOW FROM d) IN (6, 7)
      FROM GENERATE_SERIES(v_desde, v_hasta, INTERVAL '1 day') AS g(d_ts),
           LATERAL (SELECT d_ts::DATE AS d) dd
    ON CONFLICT (sk_tiempo) DO NOTHING;

    -- Usuario (con el nombre del país)
    INSERT INTO oro.dim_usuario (id_usuario_oltp, nombre_completo, email, telefono, pais, codigo_pais,
                                 tipo_cuenta_actual, tiene_alerta_ip, motivo_alerta)
    SELECT u.id_usuario, u.nombre_completo, u.email, u.telefono,
           COALESCE(p.nombre, 'No Especificado'), COALESCE(p.codigo_iso, '--'),
           u.tipo_cuenta, u.tiene_alerta_ip, u.motivo_alerta
      FROM plata.usuario u
      LEFT JOIN plata.pais p ON p.id_pais = u.id_pais
    ON CONFLICT (id_usuario_oltp) DO UPDATE SET
        nombre_completo = EXCLUDED.nombre_completo, email = EXCLUDED.email,
        telefono = EXCLUDED.telefono, pais = EXCLUDED.pais, codigo_pais = EXCLUDED.codigo_pais,
        tipo_cuenta_actual = EXCLUDED.tipo_cuenta_actual, tiene_alerta_ip = EXCLUDED.tiene_alerta_ip,
        motivo_alerta = EXCLUDED.motivo_alerta, fecha_carga = CURRENT_TIMESTAMP;

    INSERT INTO oro.dim_plan (id_plan_oltp, nombre_plan, precio_mensual)
    SELECT id_plan, nombre, precio_mensual FROM plata.plan
    ON CONFLICT (id_plan_oltp) DO UPDATE SET
        nombre_plan = EXCLUDED.nombre_plan, precio_mensual = EXCLUDED.precio_mensual;

    INSERT INTO oro.dim_artista (id_artista_oltp, nombre_artistico, titular_cuenta, banco, porcentaje_regalia_actual)
    SELECT id_artista, nombre_artistico, titular_cuenta, banco, porcentaje_vigente FROM plata.artista
    ON CONFLICT (id_artista_oltp) DO UPDATE SET
        nombre_artistico = EXCLUDED.nombre_artistico, titular_cuenta = EXCLUDED.titular_cuenta,
        banco = EXCLUDED.banco, porcentaje_regalia_actual = EXCLUDED.porcentaje_regalia_actual;

    INSERT INTO oro.dim_metodo_pago (metodo_pago)
    SELECT DISTINCT metodo_pago FROM plata.pago
    ON CONFLICT (metodo_pago) DO NOTHING;

    -- Hechos de pagos
    INSERT INTO oro.fact_pagos (id_pago_oltp, sk_tiempo, sk_usuario, sk_plan, sk_metodo_pago,
                                nro_comprobante, estado_pago, monto_pagado_bs, monto_efectivo_bs,
                                es_aprobado, es_fallido)
    SELECT p.id_pago, TO_CHAR(p.fecha_pago, 'YYYYMMDD')::INT,
           du.sk_usuario, dp.sk_plan, dm.sk_metodo_pago,
           p.nro_comprobante, p.estado, p.monto,
           CASE WHEN p.estado = 'Aprobado' THEN p.monto ELSE 0.00 END,
           CASE WHEN p.estado = 'Aprobado' THEN 1 ELSE 0 END,
           CASE WHEN p.estado = 'Fallido'  THEN 1 ELSE 0 END
      FROM plata.pago p
      JOIN oro.dim_usuario du     ON du.id_usuario_oltp = p.id_usuario
      JOIN oro.dim_plan dp        ON dp.id_plan_oltp = p.id_plan
      JOIN oro.dim_metodo_pago dm ON dm.metodo_pago = p.metodo_pago
    ON CONFLICT (id_pago_oltp) DO UPDATE SET
        estado_pago = EXCLUDED.estado_pago, monto_efectivo_bs = EXCLUDED.monto_efectivo_bs,
        es_aprobado = EXCLUDED.es_aprobado, es_fallido = EXCLUDED.es_fallido;

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    INSERT INTO oro.log_etl (capa, proceso, registros_procesados, observacion)
    VALUES ('ORO', 'Carga fact_pagos', v_filas, 'Pagos con sus 4 dimensiones');

    -- Hechos de regalías
    INSERT INTO oro.fact_regalias (id_orden_oltp, sk_tiempo_cierre, sk_artista, porcentaje_aplicado,
                                   ingresos_mes_plataforma_bs, suscriptores_activos_mes,
                                   monto_regalia_bs, estado_orden)
    SELECT o.id_orden, TO_CHAR(o.periodo, 'YYYYMMDD')::INT, da.sk_artista, o.porcentaje_aplicado,
           o.ingresos_mes, o.suscriptores_activos, o.monto, o.estado
      FROM plata.orden_pago o
      JOIN oro.dim_artista da ON da.id_artista_oltp = o.id_artista
    ON CONFLICT (id_orden_oltp) DO UPDATE SET
        monto_regalia_bs = EXCLUDED.monto_regalia_bs, estado_orden = EXCLUDED.estado_orden;

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    INSERT INTO oro.log_etl (capa, proceso, registros_procesados, observacion)
    VALUES ('ORO', 'Carga fact_regalias', v_filas, 'Órdenes de pago a artistas');

    -- Hechos de cambios de cuenta
    INSERT INTO oro.fact_cambios_cuenta (id_historial_oltp, sk_tiempo, sk_usuario, tipo_anterior,
                                         tipo_nuevo, motivo, es_baja, es_alta)
    SELECT c.id_historial, TO_CHAR(c.fecha, 'YYYYMMDD')::INT, du.sk_usuario,
           c.tipo_anterior, c.tipo_nuevo, c.motivo,
           CASE WHEN c.tipo_anterior = 'Premium' AND c.tipo_nuevo = 'Free' THEN 1 ELSE 0 END,
           CASE WHEN c.tipo_anterior = 'Free' AND c.tipo_nuevo = 'Premium' THEN 1 ELSE 0 END
      FROM plata.cambio_cuenta c
      JOIN oro.dim_usuario du ON du.id_usuario_oltp = c.id_usuario
    ON CONFLICT (id_historial_oltp) DO NOTHING;

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    INSERT INTO oro.log_etl (capa, proceso, registros_procesados, observacion)
    VALUES ('ORO', 'Carga fact_cambios_cuenta', v_filas, 'Altas y bajas de Premium');
END;
$$;

-- 3.4 Orquestador: ejecuta las tres capas en orden y deja bitácora ------
CREATE OR REPLACE PROCEDURE oro.sp_ejecutar_etl()
LANGUAGE plpgsql
AS $$
DECLARE
    v_bronce      INT;
    v_plata       INT;
    v_descartados INT;
BEGIN
    -- 1) BRONCE: copia cruda
    CALL bronce.sp_cargar_bronce();
    SELECT COUNT(*) INTO v_bronce FROM bronce.pago;
    INSERT INTO oro.log_etl (capa, proceso, registros_procesados, observacion)
    VALUES ('BRONCE', 'Copia desde oltp', v_bronce, '11 tablas copiadas tal cual (conteo de pagos)');

    -- 2) PLATA: limpieza
    CALL plata.sp_cargar_plata();
    SELECT COUNT(*) INTO v_plata FROM plata.pago;
    v_descartados := v_bronce - v_plata;
    INSERT INTO oro.log_etl (capa, proceso, registros_procesados, observacion)
    VALUES ('PLATA', 'Limpieza desde bronce', v_plata,
            'Textos, emails y teléfonos estandarizados. Pagos descartados por monto <= 0: ' || v_descartados);

    -- 3) ORO: modelo de negocio
    CALL oro.sp_cargar_oro();

    RAISE NOTICE 'ETL finalizado: bronce -> plata -> oro.';
END;
$$;


-- =====================================================================
-- 4. VISTAS KPI (capa oro, listas para Power BI y para la página web)
-- =====================================================================

-- Cubo de pagos: la tabla de hechos con sus 4 dimensiones ya unidas
CREATE OR REPLACE VIEW oro.v_bi_cubo_pagos AS
SELECT fp.sk_pago, t.fecha, t.anio, t.trimestre, t.mes, t.nombre_mes,
       u.nombre_completo AS usuario, u.pais, u.tipo_cuenta_actual, u.tiene_alerta_ip,
       p.nombre_plan AS plan, mp.metodo_pago, fp.estado_pago,
       fp.monto_pagado_bs AS monto_intentado_bs, fp.monto_efectivo_bs AS ingreso_real_bs,
       fp.es_aprobado, fp.es_fallido
  FROM oro.fact_pagos fp
  JOIN oro.dim_tiempo t        ON t.sk_tiempo = fp.sk_tiempo
  JOIN oro.dim_usuario u       ON u.sk_usuario = fp.sk_usuario
  JOIN oro.dim_plan p          ON p.sk_plan = fp.sk_plan
  JOIN oro.dim_metodo_pago mp  ON mp.sk_metodo_pago = fp.sk_metodo_pago;

-- Rentabilidad mensual: ingresos vs regalías vs utilidad neta
CREATE OR REPLACE VIEW oro.v_kpi_rentabilidad_mensual AS
SELECT t.anio, t.mes, t.nombre_mes,
       MAX(fr.suscriptores_activos_mes)   AS suscriptores_que_pagaron,
       MAX(fr.ingresos_mes_plataforma_bs) AS ingresos_brutos_bs,
       SUM(fr.monto_regalia_bs)           AS total_regalias_artistas_bs,
       MAX(fr.ingresos_mes_plataforma_bs) - SUM(fr.monto_regalia_bs) AS utilidad_neta_ajmusic_bs,
       ROUND(100.0 * (MAX(fr.ingresos_mes_plataforma_bs) - SUM(fr.monto_regalia_bs))
             / NULLIF(MAX(fr.ingresos_mes_plataforma_bs), 0), 2) AS margen_ganancia_pct
  FROM oro.fact_regalias fr
  JOIN oro.dim_tiempo t ON t.sk_tiempo = fr.sk_tiempo_cierre
 GROUP BY t.anio, t.mes, t.nombre_mes;

-- Riesgo de cuentas: usuarios con alerta de IP vs dinero que aportan
CREATE OR REPLACE VIEW oro.v_kpi_riesgo_cuentas AS
SELECT u.tipo_cuenta_actual, u.tiene_alerta_ip, u.motivo_alerta,
       COUNT(DISTINCT u.sk_usuario)           AS total_usuarios,
       COALESCE(SUM(fp.es_aprobado), 0)       AS pagos_aprobados,
       COALESCE(SUM(fp.es_fallido), 0)        AS pagos_fallidos,
       COALESCE(SUM(fp.monto_efectivo_bs), 0) AS ingresos_aportados_bs
  FROM oro.dim_usuario u
  LEFT JOIN oro.fact_pagos fp ON fp.sk_usuario = u.sk_usuario
 GROUP BY u.tipo_cuenta_actual, u.tiene_alerta_ip, u.motivo_alerta;

-- CHURN mensual: de los suscriptores que pagaron, cuántos bajaron a Free
CREATE OR REPLACE VIEW oro.v_kpi_churn_mensual AS
WITH pagantes AS (
    SELECT t.anio, t.mes, t.nombre_mes, COUNT(DISTINCT fp.sk_usuario) AS suscriptores
      FROM oro.fact_pagos fp
      JOIN oro.dim_tiempo t ON t.sk_tiempo = fp.sk_tiempo
     WHERE fp.es_aprobado = 1
     GROUP BY t.anio, t.mes, t.nombre_mes
), bajas AS (
    SELECT t.anio, t.mes, SUM(fc.es_baja) AS bajas
      FROM oro.fact_cambios_cuenta fc
      JOIN oro.dim_tiempo t ON t.sk_tiempo = fc.sk_tiempo
     GROUP BY t.anio, t.mes
)
SELECT pg.anio, pg.mes, pg.nombre_mes,
       pg.suscriptores      AS suscriptores_que_pagaron,
       COALESCE(b.bajas, 0) AS bajas_a_free,
       ROUND(100.0 * COALESCE(b.bajas, 0) / NULLIF(pg.suscriptores, 0), 2) AS churn_pct
  FROM pagantes pg
  LEFT JOIN bajas b ON b.anio = pg.anio AND b.mes = pg.mes;

-- Geografía: usuarios e ingresos por país
CREATE OR REPLACE VIEW oro.v_kpi_ingresos_por_pais AS
SELECT u.pais, u.codigo_pais,
       COUNT(DISTINCT u.sk_usuario) AS usuarios,
       COUNT(DISTINCT fp.sk_usuario) FILTER (WHERE fp.es_aprobado = 1) AS usuarios_que_pagan,
       COALESCE(SUM(fp.monto_efectivo_bs), 0) AS ingresos_bs
  FROM oro.dim_usuario u
  LEFT JOIN oro.fact_pagos fp ON fp.sk_usuario = u.sk_usuario
 GROUP BY u.pais, u.codigo_pais;

-- Métodos de pago: cuál falla más (para decidir qué método promover)
CREATE OR REPLACE VIEW oro.v_kpi_metodos_pago AS
SELECT mp.metodo_pago,
       COUNT(*)                  AS intentos,
       SUM(fp.es_aprobado)       AS aprobados,
       SUM(fp.es_fallido)        AS fallidos,
       ROUND(100.0 * SUM(fp.es_fallido) / COUNT(*), 2) AS tasa_fallo_pct,
       SUM(fp.monto_efectivo_bs) AS ingresos_bs
  FROM oro.fact_pagos fp
  JOIN oro.dim_metodo_pago mp ON mp.sk_metodo_pago = fp.sk_metodo_pago
 GROUP BY mp.metodo_pago;


-- =====================================================================
-- 5. DEMOSTRACIÓN EN VIVO (ejecutar paso a paso, en orden)
--    Requisito: haber ejecutado la demostración del archivo 02
-- =====================================================================

-- PASO 1. Las funciones de limpieza de la capa plata
SELECT plata.fn_limpiar_texto('  aNA   fLORES  ')             AS texto_limpio,     -- Ana Flores
       plata.fn_limpiar_espacios('  Jorge C.  y Los Andinos ')  AS artistico,        -- Jorge C. y Los Andinos
       plata.fn_limpiar_email('  MARCO.Mamani@Mail.com ')      AS email_limpio,     -- marco.mamani@mail.com
       plata.fn_limpiar_telefono('+591 (745) - 67890')         AS telefono_limpio;  -- +59174567890

-- PASO 2. Rosa se registra con datos "sucios" en el sistema OLTP
CALL oltp.sp_registrar_usuario('  rOSA   ', 'quispe  ', '  ROSA.Quispe@Mail.COM ', 'hash_009', 1,
                               '+591 7-111-2222', '200.87.50.9', 'huella_rosa_cel', 'Android');

-- PASO 3. Ejecutar el ETL completo: bronce -> plata -> oro
CALL oro.sp_ejecutar_etl();
SELECT * FROM oro.log_etl ORDER BY id_log;

-- PASO 4. Rosa en cada capa: cruda en bronce, limpia en plata, con su país en oro
SELECT 'BRONCE' AS capa, nombre || ' ' || apellido AS nombre, email, telefono
  FROM bronce.usuario WHERE apellido ILIKE '%quispe%' AND nombre ILIKE '%rosa%'
UNION ALL
SELECT 'PLATA', nombre_completo, email, telefono
  FROM plata.usuario WHERE nombre_completo = 'Rosa Quispe'
UNION ALL
SELECT 'ORO', nombre_completo || ' (' || pais || ')', email, telefono
  FROM oro.dim_usuario WHERE nombre_completo = 'Rosa Quispe';

-- PASO 5. Las tablas de hechos
SELECT * FROM oro.fact_pagos;
SELECT * FROM oro.fact_regalias;
SELECT * FROM oro.fact_cambios_cuenta;

-- PASO 6. Los KPIs de negocio
SELECT * FROM oro.v_kpi_rentabilidad_mensual;
SELECT * FROM oro.v_kpi_churn_mensual;
SELECT * FROM oro.v_kpi_ingresos_por_pais;
SELECT * FROM oro.v_kpi_metodos_pago;
SELECT * FROM oro.v_kpi_riesgo_cuentas;
SELECT * FROM oro.v_bi_cubo_pagos;

-- PASO 7. Correr el ETL otra vez NO duplica nada (ON CONFLICT)
CALL oro.sp_ejecutar_etl();
SELECT COUNT(*) AS pagos_en_oro FROM oro.fact_pagos;   -- sigue en 4


-- =====================================================================
-- 6. ETL NOCTURNO AUTOMÁTICO (opcional)
-- =====================================================================
-- Con pg_cron (si el servidor la tiene instalada):
--   CREATE EXTENSION IF NOT EXISTS pg_cron;
--   SELECT cron.schedule('etl_nocturno', '0 2 * * *', 'CALL oro.sp_ejecutar_etl()');
-- Sin pg_cron, en Windows: Programador de tareas que ejecute cada noche
--   psql -U postgres -d ajmusic -c "CALL oro.sp_ejecutar_etl();"
-- La página web también tiene un botón "Ejecutar ETL" en el panel de administración.
