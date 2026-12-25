import bcrypt from "bcrypt";
import { prisma } from "../../prisma/client.js";
import { generateToken } from "../utils/jwt.js";

const normalizeEmail = (email) =>
  typeof email === "string" ? email.trim().toLowerCase() : email;

const findUserByEmail = async (email) => {
  const exact = await prisma.user.findUnique({ where: { email } });
  if (exact) {
    return exact;
  }

  // Case-insensitive match without ILIKE wildcards (_ and %).
  const rows = await prisma.$queryRaw`
    SELECT id, email, password, role
    FROM "User"
    WHERE lower(email) = ${email}
    LIMIT 1
  `;

  return rows[0] ?? null;
};

/* =========================
   REGISTER
========================= */
export const register = async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const { password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: "Email y password requeridos" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const existing = await findUserByEmail(email);

    if (existing) {
      return res.status(409).json({ message: "Email ya registrado" });
    }

    const user = await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
      },
    });

    return res.status(201).json({
      id: user.id,
      email: user.email,
    });
  } catch (error) {
    console.error("REGISTER ERROR:", error);
    if (error?.code === "P2002") {
      return res.status(409).json({ message: "Email ya registrado" });
    }
    return res.status(500).json({ message: "Error en register" });
  }
};

/* =========================
   LOGIN
========================= */
export const login = async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const { password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: "Email y password requeridos" });
    }

    const user = await findUserByEmail(email);

    if (!user) {
      return res.status(401).json({ message: "Credenciales inválidas" });
    }

    const isValid = await bcrypt.compare(password, user.password);

    if (!isValid) {
      return res.status(401).json({ message: "Credenciales inválidas" });
    }

    const token = generateToken({
      id: user.id,
      email: user.email,
      role: user.role,
    });

    return res.json({
      message: "Login exitoso",
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    console.error("LOGIN ERROR:", error);
    return res.status(500).json({
      message: "Error en login",
    });
  }
};
