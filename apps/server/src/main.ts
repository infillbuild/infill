import "./env.ts";
import { createApp } from "./app.ts";
import { config } from "./config.ts";

const { app, geometry, close } = await createApp();

await app.listen({ port: config.port, host: config.host });
// The banner is for whoever started the server, not a log line.
console.log(`
  Infill is running at ${config.publicUrl}${config.signIn ? " (sign-in required)" : ""}

  Connect Claude Code:
    claude mcp add --transport http infill ${config.publicUrl}/mcp${config.signIn ? "\n    (it asks you to sign in in the browser the first time)" : ""}

  Data: ${config.dataDir}
`);

geometry
    .warmUp()
    .then(() => app.log.info(`Geometry workers ready (${geometry.description}).`))
    .catch((err) => app.log.error({ err }, "Geometry worker failed to start"));

const shutdown = async () => {
    await close();
    process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
