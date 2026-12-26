import request from "supertest";
import app from "../src/app.js";

const password = "123456";

export async function registerAndLogin(email) {
  const register = await request(app).post("/auth/register").send({ email, password });
  if (register.statusCode !== 201) {
    throw new Error(`register failed: ${register.statusCode} ${JSON.stringify(register.body)}`);
  }

  const login = await request(app).post("/auth/login").send({ email, password });
  if (login.statusCode !== 200) {
    throw new Error(`login failed: ${login.statusCode} ${JSON.stringify(login.body)}`);
  }

  return {
    token: login.body.token,
    user: login.body.user,
    auth: { Authorization: `Bearer ${login.body.token}` },
  };
}

export function uniqueEmail(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}@test.com`;
}
