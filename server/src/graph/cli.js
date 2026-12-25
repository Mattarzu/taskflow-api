import { DEFAULT_FORMAT, EXIT_INVALID } from "./constants.js";
import { analyzeSnapshotFile, invalidReport } from "./analyze.js";
import { GraphInputError } from "./errors.js";
import { formatReport } from "./report.js";
import { publicError, redactText } from "./redact.js";

const HELP = `Uso: task-graph --input <archivo.json|jsonl> [opciones]

Analizador offline y de solo lectura de un snapshot de grafo de tareas.

Opciones:
  --input, -i <ruta>         Snapshot JSON o JSONL (archivo regular)
  --format <json|markdown>   Formato del informe (default: json)
  --as-of <ISO-8601>         Instante de análisis determinista
  --at-risk-hours <n>        Umbral de holgura SLA en horas (default: 4)
  --max-bytes <n>            Tamaño máximo del snapshot
  --help, -h                 Muestra esta ayuda

Códigos de salida:
  0  Grafo acíclico y SLAs cumplidos
  1  Ciclos, dependencias huérfanas o incumplimientos SLA
  2  Entrada, argumentos, symlink o tamaño inválidos
`;

function parseArgs(argv) {
  const options = {
    input: null,
    format: DEFAULT_FORMAT,
    asOf: null,
    atRiskHours: undefined,
    maxBytes: undefined,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined) {
        throw new GraphInputError("invalid_arguments", "Falta el valor de un argumento");
      }
      i += 1;
      return value;
    };

    switch (arg) {
      case "--help":
      case "-h":
        options.help = true;
        break;
      case "--input":
      case "-i":
        options.input = next();
        break;
      case "--format":
        options.format = next();
        break;
      case "--as-of":
        options.asOf = next();
        break;
      case "--at-risk-hours": {
        const raw = next();
        const parsed = Number(raw);
        options.atRiskHours = parsed;
        break;
      }
      case "--max-bytes": {
        const raw = next();
        const parsed = Number(raw);
        options.maxBytes = parsed;
        break;
      }
      default:
        throw new GraphInputError("invalid_arguments", "Argumento no reconocido");
    }
  }

  if (options.help) {
    return options;
  }
  if (!options.input) {
    throw new GraphInputError("missing_input", "Falta --input");
  }
  if (options.format !== "json" && options.format !== "markdown") {
    throw new GraphInputError("invalid_format", "El formato debe ser json o markdown");
  }
  return options;
}

function writeInvalid(error, format) {
  const report = invalidReport(error);
  const output = formatReport(report, format === "markdown" ? "markdown" : "json");
  process.stdout.write(output);
}

export async function runCli(argv = process.argv.slice(2)) {
  let format = DEFAULT_FORMAT;
  try {
    const options = parseArgs(argv);
    format = options.format;
    if (options.help) {
      process.stdout.write(HELP);
      return 0;
    }
    const report = await analyzeSnapshotFile(options.input, {
      asOf: options.asOf,
      atRiskHours: options.atRiskHours,
      maxBytes: options.maxBytes,
    });
    process.stdout.write(formatReport(report, options.format));
    return report.exitCode;
  } catch (error) {
    const safe =
      error instanceof GraphInputError
        ? error
        : new GraphInputError("invalid_input", "Entrada inválida");
    writeInvalid(safe, format);
    if (!(error instanceof GraphInputError)) {
      process.stderr.write(`${redactText(publicError("invalid_input", "Entrada inválida").message)}\n`);
    }
    return EXIT_INVALID;
  }
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("cli.js");
if (isDirectRun) {
  const code = await runCli();
  process.exit(code);
}
