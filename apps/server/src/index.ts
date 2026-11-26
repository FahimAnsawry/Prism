import { createApp } from "./app.js";
import { catchProcessErrors } from "./errors.js";
import { attachRealtime } from "./realtime.js";
import { startPurges } from "./tombstones.js";

catchProcessErrors();

const clientUrl = process.env["CLIENT_URL"];
if (!clientUrl) throw new Error("CLIENT_URL is not set");
const port = Number(process.env["PORT"] ?? 4000);

const server = createApp(clientUrl).listen(port, () => {
  console.log(`Prism server listening on http://localhost:${port}`);
});

// Socket.IO shares the HTTP server: live element updates for open board tabs.
attachRealtime(server, clientUrl);

// Every hour: deleted elements and finished edit requests older than 30 days, and OAuth tokens
// that can no longer be used, are removed for good (src/tombstones.ts).
startPurges();
