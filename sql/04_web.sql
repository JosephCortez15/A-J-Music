-- =====================================================================
--  A&J MUSIC - Plataforma de streaming de música
--  PARTE 4: SOPORTE PARA LA PÁGINA WEB (proyecto integrador)
--  Requisito: haber ejecutado antes 01, 02 y 03.
--
--  Qué agrega este archivo:
--    1. pgcrypto: contraseñas guardadas con bcrypt (nunca en texto) y search_path de la base.
--    2. Contraseña de demostración "demo123" para los usuarios de prueba.
--    3. sp_suscribir: el oyente compra un plan desde la página (pago + alta a Premium).
--    4. sp_cobro_renovacion: simula el cobro mensual; si falla, salta trg_pago_fallido.
--    5. v_usuarios_web: lo que la página necesita saber de cada usuario (roles, plan).
--    6. Oyentes y artistas de demostración para la etapa NoSQL (registrados con el
--       mismo procedimiento que usa la página, así pasan por todos los controles).
--  Se puede volver a ejecutar sin errores.
-- =====================================================================

SET search_path TO oltp;

-- 1. Extensión para cifrar contraseñas (viene incluida con PostgreSQL y en Neon)
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

-- La página trabaja sobre el esquema oltp: se fija para toda conexión nueva a esta base
-- (en la nube no se puede pasar el esquema al conectar, así que se deja guardado aquí)
DO $$
BEGIN
    EXECUTE format('ALTER DATABASE %I SET search_path = oltp, public', current_database());
END;
$$;

-- 2. Contraseña "demo123" (cifrada con bcrypt) para los usuarios de prueba
UPDATE usuario
   SET password_hash = public.crypt('demo123', public.gen_salt('bf'))
 WHERE password_hash NOT LIKE '$2%';          -- solo las que aún no están cifradas


-- =====================================================================
-- 3. SUSCRIBIRSE DESDE LA PÁGINA
--    Crea la suscripción, registra el pago aprobado y sube la cuenta a Premium.
--    Es un procedimiento: si algo falla, no queda nada a medias.
-- =====================================================================
CREATE OR REPLACE PROCEDURE sp_suscribir(
    p_id_usuario  INT,
    p_id_plan     INT,
    p_metodo      VARCHAR      -- 'Tarjeta', 'QR' o 'Transferencia'
)
LANGUAGE plpgsql
SET search_path = oltp
AS $$
DECLARE
    v_precio          DECIMAL(10,2);
    v_dias            INT;
    v_id_suscripcion  INT;
    v_id_pago         INT;
    v_tipo            VARCHAR(10);
BEGIN
    SELECT precio_mensual, duracion_dias INTO v_precio, v_dias
      FROM plan WHERE id_plan = p_id_plan AND activo;
    IF v_precio IS NULL THEN
        RAISE EXCEPTION 'El plan % no existe o no está activo', p_id_plan;
    END IF;

    -- Las suscripciones cuyo periodo ya terminó pasan a "Vencida"
    UPDATE suscripcion SET estado = 'Vencida'
     WHERE id_usuario = p_id_usuario AND estado = 'Activa' AND fecha_fin < CURRENT_DATE;

    -- Regla: una sola suscripción activa (el índice único también lo impide)
    IF EXISTS (SELECT 1 FROM suscripcion WHERE id_usuario = p_id_usuario AND estado = 'Activa') THEN
        RAISE EXCEPTION 'Ya tienes una suscripción activa';
    END IF;

    INSERT INTO suscripcion (id_usuario, id_plan, fecha_inicio, fecha_fin)
    VALUES (p_id_usuario, p_id_plan, CURRENT_DATE, CURRENT_DATE + v_dias)
    RETURNING id_suscripcion INTO v_id_suscripcion;

    INSERT INTO pago (id_suscripcion, nro_comprobante, monto, metodo_pago, estado)
    VALUES (v_id_suscripcion, 'WEB-' || LPAD(v_id_suscripcion::TEXT, 6, '0'), v_precio, p_metodo, 'Aprobado')
    RETURNING id_pago INTO v_id_pago;

    SELECT tipo_cuenta INTO v_tipo FROM usuario WHERE id_usuario = p_id_usuario;
    IF v_tipo = 'Free' THEN
        UPDATE usuario SET tipo_cuenta = 'Premium' WHERE id_usuario = p_id_usuario;
        INSERT INTO historial_cuenta (id_usuario, id_pago, tipo_anterior, tipo_nuevo, motivo)
        VALUES (p_id_usuario, v_id_pago, 'Free', 'Premium', 'Suscripción desde la página web');
    END IF;
END;
$$;


-- =====================================================================
-- 4. COBRO DE RENOVACIÓN (lo usa el administrador para la demostración)
--    p_aprobado = FALSE simula una tarjeta rechazada: el pago entra como
--    "Fallido" y trg_pago_fallido baja la cuenta a Free automáticamente.
-- =====================================================================
CREATE OR REPLACE PROCEDURE sp_cobro_renovacion(p_id_usuario INT, p_aprobado BOOLEAN)
LANGUAGE plpgsql
SET search_path = oltp
AS $$
DECLARE
    v_id_suscripcion  INT;
    v_precio          DECIMAL(10,2);
    v_n               INT;
BEGIN
    SELECT s.id_suscripcion, pl.precio_mensual INTO v_id_suscripcion, v_precio
      FROM suscripcion s JOIN plan pl ON pl.id_plan = s.id_plan
     WHERE s.id_usuario = p_id_usuario AND s.estado = 'Activa';

    IF v_id_suscripcion IS NULL THEN
        RAISE EXCEPTION 'El usuario % no tiene una suscripción activa para cobrar', p_id_usuario;
    END IF;

    SELECT COUNT(*) + 1 INTO v_n FROM pago;
    INSERT INTO pago (id_suscripcion, nro_comprobante, monto, metodo_pago, estado)
    VALUES (v_id_suscripcion, 'REN-' || LPAD(v_n::TEXT, 6, '0'), v_precio, 'Tarjeta',
            CASE WHEN p_aprobado THEN 'Aprobado' ELSE 'Fallido' END);
    -- Si fue Fallido, aquí ya actuó trg_pago_fallido (suscripción suspendida, cuenta Free)
END;
$$;


-- =====================================================================
-- 5. VISTA PARA LA PÁGINA: usuario con sus roles y su plan actual
-- =====================================================================
CREATE OR REPLACE VIEW v_usuarios_web AS
SELECT u.id_usuario, u.nombre, u.apellido, u.email, u.telefono, u.tipo_cuenta, u.estado,
       p.nombre AS pais,
       ARRAY_AGG(DISTINCT r.nombre) AS roles,
       (SELECT pl.nombre FROM suscripcion s JOIN plan pl ON pl.id_plan = s.id_plan
         WHERE s.id_usuario = u.id_usuario AND s.estado = 'Activa' LIMIT 1) AS plan_activo
  FROM usuario u
  JOIN pais p              ON p.id_pais = u.id_pais
  LEFT JOIN usuario_rol ur ON ur.id_usuario = u.id_usuario
  LEFT JOIN rol r          ON r.id_rol = ur.id_rol
 GROUP BY u.id_usuario, p.nombre;


-- =====================================================================
-- 6. USUARIOS DE DEMOSTRACIÓN PARA LA ETAPA NoSQL
--    24 oyentes nuevos, registrados con sp_registrar_usuario (cada uno con su
--    celular, su dispositivo y su IP), y 2 de ellos convertidos en artistas.
--    Sus reproducciones se guardan en MongoDB (ver carpeta nosql/).
-- =====================================================================
DO $$
DECLARE
    v_nombres   TEXT[] := ARRAY['Sofía','Mateo','Valentina','Sebastián','Camila','Nicolás',
                                'Lucía','Gabriel','Daniela','Joaquín','Mariana','Andrés',
                                'Fernanda','Rodrigo','Paola','Tomás','Isabel','Martín',
                                'Gabriela','Emilio','Natalia','Bruno','Renata','Iván'];
    v_apellidos TEXT[] := ARRAY['Choque','Vargas','Mendoza','Rojas','Apaza','Torrez',
                                'Gutiérrez','Mamani','Salazar','Peña','Copa','Rivera',
                                'Alanoca','Suárez','Limachi','Herrera','Ticona','Cruz',
                                'Arce','Paredes','Quisbert','Medina','Céspedes','Rocha'];
    v_paises    INT[]  := ARRAY[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,2,2,2,3,3,4,4,1];
    v_email     TEXT;
    i           INT;
BEGIN
    FOR i IN 1..24 LOOP
        v_email := LOWER(TRANSLATE(v_nombres[i] || '.' || v_apellidos[i], 'áéíóúñÁÉÍÓÚÑ', 'aeiounAEIOUN')) || '@demo.bo';
        IF NOT EXISTS (SELECT 1 FROM usuario WHERE email = v_email) THEN
            CALL sp_registrar_usuario(v_nombres[i], v_apellidos[i], v_email,
                                      public.crypt('demo123', public.gen_salt('bf')), v_paises[i],
                                      '+5917' || LPAD((7000000 + i)::TEXT, 7, '0'),
                                      '10.20.' || i || '.' || (i * 7),
                                      'huella_demo_' || i,
                                      (ARRAY['Web','Android','iOS'])[1 + i % 3]);
        END IF;
    END LOOP;
END;
$$;

-- Dos oyentes de demostración se vuelven artistas (rock y música urbana)
DO $$
DECLARE
    v_id INT;
BEGIN
    SELECT id_usuario INTO v_id FROM usuario WHERE email = 'rodrigo.suarez@demo.bo';
    IF NOT EXISTS (SELECT 1 FROM artista WHERE id_artista = v_id) THEN
        CALL sp_convertir_en_artista(v_id, 'Los del Alto', 'Banco Unión', '1000777001', 3.00);
    END IF;

    SELECT id_usuario INTO v_id FROM usuario WHERE email = 'ivan.rocha@demo.bo';
    IF NOT EXISTS (SELECT 1 FROM artista WHERE id_artista = v_id) THEN
        CALL sp_convertir_en_artista(v_id, 'DJ Illimani', 'BNB', '2050777002', 3.00);
    END IF;
END;
$$;

-- Actualizar el Data Warehouse con los usuarios nuevos
CALL oro.sp_ejecutar_etl();

-- Comprobación: usuarios que puede usar la página (contraseña de todos: demo123)
SELECT id_usuario, nombre, apellido, email, tipo_cuenta, roles, plan_activo
  FROM v_usuarios_web ORDER BY id_usuario;
