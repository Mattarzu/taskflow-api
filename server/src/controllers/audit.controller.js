import {
  AUDIT_FORMATS,
  buildAuditReport,
  formatAuditReport,
  parseAsOf,
} from "../audit/export.js";

const requireUserId = (req, res) => {
  if (!Number.isInteger(req.user?.id) || req.user.id <= 0) {
    res.status(401).json({ message: "Token inválido" });
    return null;
  }
  return req.user.id;
};

export const getAuditExport = async (req, res) => {
  try {
    const userId = requireUserId(req, res);
    if (userId === null) {
      return;
    }

    const format = req.query.format ?? "json";
    if (!AUDIT_FORMATS.includes(format)) {
      return res.status(400).json({
        message: "Formato inválido",
        error: { code: "INVALID_FORMAT" },
      });
    }

    const asOfResult = parseAsOf(req.query.asOf);
    if (asOfResult.error) {
      return res.status(400).json({
        message: "asOf inválido",
        error: { code: "INVALID_AS_OF" },
      });
    }

    const report = await buildAuditReport(userId, asOfResult.asOf);

    if (format === "json") {
      return res.status(200).json(report);
    }

    const formatted = formatAuditReport(report, format);
    res.setHeader("Content-Type", formatted.contentType);
    return res.status(200).send(formatted.body);
  } catch (error) {
    console.error("Error al exportar auditoría:", error);
    return res.status(500).json({
      message: "Error interno del servidor",
    });
  }
};
