/**
 * Creates the public demo account that the web app's guest buttons sign in to (DEMO_EMAIL,
 * DEMO_PASSWORD and optional DEMO_NAME from .env), or resets it: its password, name and verified
 * email go back to the seeded values. It goes through Better Auth's own adapter and password
 * hashing, so the account signs in like any other, and no verification or welcome email is sent.
 * Then it fills the account with fresh copies of the boards DEMO_BOARD_IDS names
 * (demo-boards.ts), replacing what visitors left there.
 *
 *   pnpm --filter @prism/server seed:demo        (development, from source)
 *   node dist/scripts/seed-demo.js               (production, after build)
 */
import { auth } from "../auth.js";
import { prisma } from "../db/client.js";
import { DEMO_BOARD_IDS, restoreDemoBoards } from "../demo-boards.js";
import { DEMO_EMAIL } from "../demo.js";

/** Creates the account, or puts its sign-in back as seeded. */
async function seedAccount(password: string, name: string, email: string) {
  const context = await auth.$context;
  const hash = await context.password.hash(password);
  const found = await context.internalAdapter.findUserByEmail(email, { includeAccounts: true });

  if (!found) {
    const user = await context.internalAdapter.createUser(
      { email, name, emailVerified: true },
      { method: "admin" },
    );
    await context.internalAdapter.createAccount({
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: hash,
    });
    console.log(`[Prism] Created the demo account ${email}.`);
    return;
  }

  const { user, accounts } = found;
  await context.internalAdapter.updateUser(user.id, { name, emailVerified: true });
  if (accounts.some((account) => account.providerId === "credential")) {
    await context.internalAdapter.updatePassword(user.id, hash);
  } else {
    await context.internalAdapter.createAccount({
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: hash,
    });
  }
  // Signs out every open demo session, so the reset takes effect everywhere.
  await prisma.session.deleteMany({ where: { userId: user.id } });
  console.log(`[Prism] Reset the demo account ${email}.`);
}

async function main() {
  const password = process.env["DEMO_PASSWORD"];
  const name = process.env["DEMO_NAME"]?.trim() || "Guest";
  if (!DEMO_EMAIL || !password) throw new Error("Set DEMO_EMAIL and DEMO_PASSWORD first.");

  await seedAccount(password, name, DEMO_EMAIL);

  if (DEMO_BOARD_IDS.length === 0) {
    console.log("[Prism] DEMO_BOARD_IDS is empty: the demo account keeps its boards.");
    return;
  }
  const copied = await restoreDemoBoards();
  console.log(`[Prism] Copied ${copied} of ${DEMO_BOARD_IDS.length} boards into the demo account.`);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error("[Prism] Couldn't seed the demo account:", error);
    process.exit(1);
  });
