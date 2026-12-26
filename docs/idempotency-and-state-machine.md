# Idempotencia, máquina de estados y auditoría

Este documento describe el contrato de las mutaciones de tareas, las transiciones permitidas y la exportación de auditoría de solo lectura.

## Máquina de estados

Cada tarea tiene un `status` determinista:

| Estado | `completed` |
| --- | --- |
| `open` | `false` |
| `in_progress` | `false` |
| `done` | `true` |
| `cancelled` | `false` |

Las tareas nuevas nacen en `open`. El campo legado `completed` se mantiene sincronizado: `true` equivale a `done` y `false` equivale a `open`.

### Transiciones permitidas

```
open         -> in_progress | done | cancelled
in_progress  -> open | done | cancelled
done         -> open
cancelled    -> open
```

Cualquier otro salto, incluido repetir el estado actual, se rechaza con `409 Conflict` y **no** persiste cambios (tampoco el título enviado en el mismo PATCH):

```json
{
  "message": "Transición de estado inválida",
  "error": {
    "code": "INVALID_TRANSITION",
    "from": "cancelled",
    "to": "done",
    "allowed": ["open"]
  }
}
```

`PATCH /tasks/:id` acepta `status`, `completed`, `title` y `dueAt`. Un PATCH solo de título sigue permitido en estados terminales.

## Idempotencia

`POST /tasks` y `PATCH /tasks/:id` aceptan el header opcional `Idempotency-Key`.

- Formato: 1–255 caracteres ASCII imprimibles, sin espacios.
- Alcance: por usuario autenticado. La misma clave en otro usuario es independiente.
- Hash: SHA-256 del método, la ruta y el payload canónico (título recortado, `status`/`completed`/`dueAt` normalizados).
- Replay: misma clave + mismo hash → misma respuesta HTTP (status y body) y un solo efecto.
- Conflicto: misma clave + hash distinto → `409` con `error.code = IDEMPOTENCY_CONFLICT`.
- Validación fallida (`400`) **no** consume la clave; el cliente puede reintentar.
- Las peticiones concurrentes con la misma clave esperan al primer intento y devuelven su resultado.

Ejemplo:

```bash
curl -X POST http://localhost:3000/tasks \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: create-task-001" \
  -d '{"title":"Preparar informe"}'
```

Sin el header, el API conserva el comportamiento anterior: cada POST crea una tarea distinta.

## Auditoría

### HTTP

`GET /tasks/audit?format=json|csv|markdown&asOf=<ISO-8601>`

- Requiere JWT.
- Solo lectura; no muta tareas.
- Alcance: tareas y transiciones del usuario autenticado.
- `asOf` fija el instante de SLA/latencia. Si se omite, se usa el reloj del servidor.
- Conteos, listas e historial se ordenan por id para que dos exportaciones con el mismo `asOf` coincidan.

El JSON incluye `counts`, `tasks` (con `slaStatus`), `transitions`, `sla` y `latency` (`meanMs`, `p50Ms`, `p95Ms`).

### CLI

Desde `server/`:

```bash
node scripts/task-audit.js --user-id 1 --format json --as-of 2026-12-26T12:00:00.000Z
node scripts/task-audit.js --user-id 1 --format csv --as-of 2026-12-26T12:00:00.000Z
node scripts/task-audit.js --user-id 1 --format markdown --as-of 2026-12-26T12:00:00.000Z
```

Códigos de salida: `0` correcto, `2` argumentos inválidos.

## SLA y latencia

- Si la tarea no tiene `dueAt`, el vencimiento es `createdAt + 24h`.
- `cancelled` no entra en SLA (`none`).
- `done` cumple si `completedAt <= dueAt`.
- `open` / `in_progress` incumplen si `asOf >= dueAt`; están `at_risk` si faltan 4 horas o menos.
- La latencia es `completedAt - createdAt` en milisegundos; los percentiles usan nearest-rank.
