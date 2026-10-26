import { createApp } from "./app.ts";
import { config } from "./config.ts";

const { app, geometry, close } = await createApp();

await app.listen({ port: config.port, host: config.host });
console.log(`
  Infill is running at ${config.publicUrl}${config.signIn ? " (sign-in required)" : ""}

  Connect Claude Code:
    claude mcp add --transport http infill ${config.publicUrl}/mcp

  Data: ${config.dataDir}
`);

geometry
    .warmUp()
    .then(() => console.log("  Geometry worker ready."))
    .catch((err) => console.error("  Geometry worker failed to start:", err.message));

const shutdown = async () => {
    await close();
    process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
