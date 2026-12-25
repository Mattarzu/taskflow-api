import { verifyToken } from "../utils/jwt.js";

const isAuthenticatedUser = (decoded) =>
  decoded !== null &&
  typeof decoded === "object" &&
  Number.isInteger(decoded.id) &&
  decoded.id > 0;

export const authMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).json({ message: "Token requerido" });
  }

  const [scheme, token] = authHeader.split(" ");

  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) {
    return res.status(401).json({ message: "Token inválido" });
  }

  try {
    const decoded = verifyToken(token);

    if (!isAuthenticatedUser(decoded)) {
      return res.status(401).json({ message: "Token inválido" });
    }

    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ message: "Token inválido" });
  }
};
