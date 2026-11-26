// Shared by the server tests that need a database (TEST_DATABASE_URL; see vitest.config.ts).
// App modules are imported inside the helpers, not at the top of a test file: importing them
// starts Better Auth, which connects to the database, and the tests without one are skipped.

import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { BoardElement } from "@prism/shared";

/** Whether the database tests run (they're skipped without a test database). */
export const DB_TESTS = Boolean(process.env["TEST_DATABASE_URL"]);

/** The web app's origin: the one CORS and Better Auth trust (CLIENT_URL in vitest.config.ts). */
export const CLIENT_ORIGIN = "http://localhost:5173";

/** The app on a free port of this machine. */
export async function startApp() {
  const { createApp } = await import("../src/app.js");
  const server = createApp(CLIENT_ORIGIN).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export type TestApp = Awaited<ReturnType<typeof startApp>>;

export interface TestUser {
  id: string;
  email: string;
  password: string;
  /** The Cookie header that signs a request in as this user (once signIn has run). */
  cookie: string;
}

/** A user with a verified email and a password, made as seed:demo makes the demo account. */
export async function createUser(
  name: string,
  email = `${name}-${randomUUID()}@test.prism.invalid`,
): Promise<TestUser> {
  const { auth } = await import("../src/auth.js");
  const context = await auth.$context;
  const password = `pw-${randomUUID()}`;
  const user = await context.internalAdapter.createUser(
    { email, name, emailVerified: true },
    { method: "admin" },
  );
  await context.internalAdapter.createAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: await context.password.hash(password),
  });
  return { id: user.id, email, password, cookie: "" };
}

/** Signs `user` in through the API, as the web app does; returns the session cookie header. */
export async function signIn(app: TestApp, user: TestUser, origin = CLIENT_ORIGIN) {
  const res = await fetch(`${app.url}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ email: user.email, password: user.password }),
  });
  return {
    status: res.status,
    cookie: res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  };
}

/** A user made and signed in. */
export async function signedInUser(app: TestApp, name: string) {
  const user = await createUser(name);
  const { status, cookie } = await signIn(app, user);
  if (status !== 200 || !cookie) throw new Error(`Couldn't sign in ${name}: ${status}`);
  user.cookie = cookie;
  return user;
}

/** Deletes test users; their boards, projects and sessions go with them (onDelete: Cascade). */
export async function deleteUsers(users: (TestUser | undefined)[]) {
  const { prisma } = await import("../src/db/client.js");
  const ids = users.flatMap((user) => (user ? [user.id] : []));
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

/** A JSON request to the app, as `user` (or signed out). Returns the status and parsed body. */
export async function call(
  app: TestApp,
  user: TestUser | null,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
) {
  const res = await fetch(`${app.url}${path}`, {
    method,
    headers: {
      Origin: CLIENT_ORIGIN,
      ...(user && { Cookie: user.cookie }),
      ...(body !== undefined && { "Content-Type": "application/json" }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = text;
  }
  return { status: res.status, body: json as Record<string, unknown> };
}

/** A plain rectangle, version 1, as the browser would create it. */
export function rect(fields: Partial<BoardElement> = {}): BoardElement {
  return {
    id: randomUUID(),
    type: "rect",
    x: 0,
    y: 0,
    width: 100,
    height: 80,
    rotation: 0,
    z: 0,
    stroke: "#3d3b4f",
    fill: null,
    strokeWidth: 2,
    strokeStyle: "solid",
    sketch: false,
    opacity: 1,
    updatedBy: "user",
    version: 1,
    ...fields,
  };
}
