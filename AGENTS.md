# taskflow-api

- Seguí `.codex-instructions.md` para la API en `server/` y su integración con Prisma. Verificá el destino de pruebas sin imprimir la URL de conexión. No uses la base de producción.
- Desde `server/`, ejecutá `npm test` solo con PostgreSQL de pruebas aislado. Para cambios de esquema revisá la migración y la generación del cliente. Separá ese control del arranque de contenedores que aplica migraciones.
