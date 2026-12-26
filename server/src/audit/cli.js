import { prisma } from "../../prisma/client.js";
import {
  AUDIT_FORMATS,
  buildAuditReport,
  formatAuditReport,
  parseAsOf,
} from "./export.js";

const HELP = `Uso: task-audit --user-id <id> [opciones]

Exportación de solo lectura de conteos, transiciones y métricas SLA/latencia.

Opciones:
  --user-id <n>                 Usuario dueño de las tareas
  --format <json|csv|markdown>  Formato de salida (default: json)
  --as-of <ISO-8601>            Instante determinista de evaluación
  --help, -h                    Muestra esta ayuda

Códigos de salida:
  0  Exportación correcta
  2  Argumentos inválidos
`;

function parseArgs(argv) {
  const options = {
    userId: null,
    format: "json",
    asOf: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined) {
        throw new Error("missing_value");
      }
      i += 1;
      return value;
    };

    switch (arg) {
      case "--help":
      case "-h":
        options.help = true;
        break;
      case "--user-id":
        options.userId = next();
        break;
      case "--format":
        options.format = next();
        break;
      case "--as-of":
        options.asOf = next();
        break;
      default:
        throw new Error("unknown_argument");
    }
  }

  return options;
}

export async function runCli(argv) {
  try {
    const options = parseArgs(argv);
    if (options.help) {
      process.stdout.write(HELP);
      return 0;
    }

    if (!options.userId || !/^[1-9]\d*$/.test(options.userId)) {
      process.stderr.write("user-id inválido\n");
      return 2;
    }
    if (!AUDIT_FORMATS.includes(options.format)) {
      process.stderr.write("format inválido\n");
      return 2;
    }

    const asOfResult = parseAsOf(options.asOf);
    if (asOfResult.error) {
      process.stderr.write("asOf inválido\n");
      return 2;
    }

    const report = await buildAuditReport(Number(options.userId), asOfResult.asOf);
    const formatted = formatAuditReport(report, options.format);
    process.stdout.write(formatted.body);
    return 0;
  } catch {
    process.stderr.write("argumentos inválidos\n");
    return 2;
  } finally {
    await prisma.$disconnect();
  }
}
