# Validador offline de grafos de tareas

Herramienta de **solo lectura** para inspeccionar un snapshot local JSON/JSONL de tareas, detectar problemas de dependencias, calcular la ruta crítica y evaluar SLAs. No abre sockets, no llama servicios externos y no modifica el archivo de entrada.

El API HTTP existente (`/auth`, `/tasks`, `/health`) no cambia.

## Uso

Desde `server/`:

```bash
node scripts/task-graph.js --input tests/fixtures/task-graph/clean-dag.json --format json --as-of 2026-12-25T00:00:00.000Z
node scripts/task-graph.js --input tests/fixtures/task-graph/clean-dag.jsonl --format markdown
```

También se puede importar el módulo:

```js
import { analyzeSnapshotFile } from "./src/graph/index.js";

const report = await analyzeSnapshotFile("tests/fixtures/task-graph/clean-dag.json", {
  asOf: "2026-12-25T00:00:00.000Z",
});
```

## Snapshot

Acepta:

- un objeto `{ "tasks": [ ... ], "asOf": "<ISO-8601>" }`
- un arreglo de tareas
- JSONL (una tarea por línea)

Campos reconocidos por tarea:

| Campo | Notas |
| --- | --- |
| `id` | string o entero; obligatorio |
| `title` | opcional |
| `completed` | opcional; si es `true`, la duración restante es 0 |
| `durationHours` / `duration` | horas; si falta, se asume `1` (compatible con el schema actual de `/tasks`) |
| `dependsOn` / `dependencies` | IDs predecesores (finish-to-start) |
| `deadline` | ISO-8601 |
| `deadlineHours` | deadline relativo al origen del proyecto |

Los campos extra del API actual (`userId`, `createdAt`) se ignoran.

## Análisis

- IDs duplicados, duraciones/deadlines inválidos, symlinks, archivos no regulares y snapshots demasiado grandes → entrada inválida
- ciclos y dependencias huérfanas
- orden topológico determinista
- early/late start & finish, holgura total y ruta crítica
- SLA: `breached` si el early finish supera el deadline, o si `--as-of` ya pasó el deadline de una tarea incompleta
- `at_risk` si la holgura respecto del deadline es ≤ `--at-risk-hours` (default 4)

`--as-of` fija el origen del proyecto. Con ese flag no se usa el reloj de pared.

## Códigos de salida

| Código | Significado |
| --- | --- |
| `0` | Grafo acíclico y SLAs cumplidos |
| `1` | Ciclos, dependencias huérfanas o incumplimientos SLA |
| `2` | Argumentos, JSON, symlink, archivo no regular o tamaño inválidos |

Los informes `--format json` y `--format markdown` son deterministas. Los errores no incluyen rutas ni secretos/tokens en claro.

## Límites

- tamaño por defecto: 2 MiB (`--max-bytes`, tope 8 MiB)
- máximo 10 000 tareas
- solo archivos regulares; se rechazan enlaces simbólicos
