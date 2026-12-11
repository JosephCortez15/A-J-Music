# A&J Music – Proyecto integrador de Base de Datos II

Proyecto de **Base de Datos II** · Ingeniería de Sistemas · Universidad Católica Boliviana (UCB)
Integrantes: Joseph Wendell Hans Cortez Chura · Alan Nilz Ticona Ramos

A&J Music es una plataforma boliviana de streaming de música. El proyecto tiene tres etapas, y las tres funcionan juntas en una página web:

| Etapa | Tecnología | Qué resuelve |
| --- | --- | --- |
| 1. Transaccional (OLTP) | PostgreSQL, esquema `oltp` | Usuarios, roles, suscripciones, pagos y regalías sin pérdidas ni cuentas duplicadas |
| 2. Data Warehouse | PostgreSQL, esquemas `bronce`, `plata` y `oro` | ETL con arquitectura medallón y KPIs de negocio (margen, churn, países, métodos de pago) |
| 3. NoSQL y minería | MongoDB + Weka | Catálogo flexible, playlists, logs de actividad y segmentación de oyentes con K-means |

![Arquitectura del sistema](diagramas/arquitectura_sistema.png)

## Estructura del repositorio

```
A-J-Music/
├── README.md
├── sql/
│   ├── 01_tablas.sql                  ← 14 tablas, restricciones y datos de prueba
│   ├── 02_funciones_procedimientos.sql ← funciones, triggers, procedimientos, vistas y demostración
│   ├── 03_data_warehouse.sql          ← bronce, plata, oro, ETL y vistas KPI
│   └── 04_web.sql                     ← soporte para la página (bcrypt, suscripción, usuarios demo)
├── nosql/
│   ├── datos/catalogo.json            ← 28 canciones, 2 podcasts y 1 álbum (estructura flexible)
│   ├── consultas_mongosh.js           ← consultas de demostración para Compass o mongosh
│   └── weka/ajmusic_oyentes.arff      ← dataset para Weka (lo genera "npm run weka")
├── web/
│   ├── config.js                      ← conexiones (contraseña de PostgreSQL aquí)
│   ├── server.js                      ← API REST (Node.js + Express)
│   ├── seed-mongo.js                  ← carga MongoDB
│   ├── exportar-weka.js               ← exporta el ARFF
│   ├── lib/                           ← conexiones y analítica (K-means)
│   ├── public/                        ← la página (HTML, CSS y JavaScript)
│   ├── exportar-powerbi.js            ← CSV de MongoDB para Power BI
│   └── iniciar.bat                    ← inicia todo en Windows con doble clic
├── powerbi/                           ← medidas DAX, CSV de géneros y diseño del tablero
├── render.yaml                        ← despliegue en Render (nube)
└── diagramas/                         ← ER, medallón, constelación, colecciones y arquitectura
```

## Requisitos

- PostgreSQL 14 o superior, con pgAdmin 4
- MongoDB Community Server 6 o superior, con MongoDB Compass
- Node.js 18 o superior (LTS)
- Weka 3.8, solo para la parte de minería de datos

## Instalación (unos 10 minutos)

1. **PostgreSQL.** En pgAdmin, crear la base `ajmusic`. Abrir el Query Tool y ejecutar completos, en este orden: `01_tablas.sql`, `02_funciones_procedimientos.sql`, `03_data_warehouse.sql` y `04_web.sql`.
2. **Configuración.** En `web/config.js`, poner la contraseña del usuario `postgres`.
3. **Página web.** En una terminal, dentro de la carpeta `web`:
   ```
   npm install
   npm run seed
   npm start
   ```
   En Windows se puede hacer doble clic en `web/iniciar.bat`.
4. Abrir **http://localhost:3000**.

Cuentas de demostración (contraseña `demo123`):

| Rol | Correo |
| --- | --- |
| Administrador | admin@ajmusic.bo |
| Oyente Premium | luis.mamani@mail.com |
| Oyente Free | carla.quispe@mail.com |
| Artista | jorge.condori@mail.com |

Para reiniciar todo, se vuelven a ejecutar los 4 scripts SQL y `npm run seed`.

## En la nube (sin depender de una computadora)

| Pieza | Servicio gratuito | Variable |
| --- | --- | --- |
| PostgreSQL | Neon (los mismos 4 scripts) | `DATABASE_URL` |
| MongoDB | MongoDB Atlas M0 (se carga solo al primer arranque) | `MONGO_URI` |
| Página | Render, con `render.yaml` (New → Blueprint) | — |

Las claves se escriben en Render, nunca en el repositorio. La guía paso a paso se entrega aparte.

## Power BI

Conectar Power BI a las vistas `oro.v_kpi_*` y `oro.v_bi_cubo_pagos`, y cargar `powerbi/generos_rentables.csv` (sale de MongoDB con `npm run powerbi`). Ver `powerbi/README.md`.

## Reglas de negocio

- **Un número de celular = un perfil.** Máximo **2 cuentas por dispositivo**: la huella se guarda como hash SHA-256 en la tabla `dispositivo`. La IP compartida solo genera **alerta**.
- Una sola suscripción **activa** por usuario y un solo contrato **vigente** por artista.
- Un **pago fallido** baja la cuenta a Free sin borrar al usuario (`trg_pago_fallido`).
- Un mes **no se cierra dos veces** y un artista **no cobra dos veces** el mismo mes.
- La cuenta **Free** salta hasta 6 canciones por hora, tiene hasta 3 playlists y no ve letras sincronizadas. **Premium** no tiene esos límites.

## Documentación

- Manual técnico, manual de usuario, guía de despliegue y guía de estudio (PDF/Word), entregados aparte.
- Diagramas en `diagramas/`.

## Cronograma de defensas

| Defensa | Fecha |
| --- | --- |
| Modelo transaccional (ER) | 03/11/2026 |
| Procedimientos y funciones | 10/11/2026 |
| Data Warehouse | 17/11/2026 |
| NoSQL | 24/11/2026 |
| Proyecto integrador (funcionalidad) | 11/12/2026 |

## Reproductor con audio real y letra sincronizada
- Cada canción del catálogo (MongoDB) tiene `audio_url` → `web/public/audio/trk_XXX.mp3` (pistas instrumentales propias).
- La letra (`letra.lineas[]`) tiene el segundo `t` de cada línea; la página la resalta al ritmo del audio.
- Panel desplegable a la derecha (botón **Letra ☰**): portada, letra, créditos y cola.
- Regla de negocio: la cuenta **Free** ve la letra bloqueada; **Premium** la ve completa.
- En una base Mongo ya cargada (Atlas), el servidor agrega `audio_url` y las letras al arrancar (`actualizarCatalogo`).
