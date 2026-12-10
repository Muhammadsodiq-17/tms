import { createServer } from "node:http";
import { loadEnvConfig } from "@next/env";

function readPort(argv: readonly string[]): number {
  const index = argv.indexOf("--port");
  const raw = index === -1 ? process.env.PORT : argv[index + 1];
  const port = Number(raw ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid port: ${raw}`);
  return port;
}

async function main(): Promise<void> {
  const dev = !process.argv.includes("--prod");
  Object.assign(process.env, { NODE_ENV: dev ? "development" : "production" });
  loadEnvConfig(process.cwd(), dev);
  const port = readPort(process.argv);

  // Imported after the environment is ready.
  const { default: next } = await import("next");
  const { getEnv } = await import("./src/lib/env");
  const { getOrdersDeps } = await import("./src/server/orders/deps");
  const { hasFeature } = await import("./src/server/plans/deps");
  const { attachGateway } = await import("./src/server/realtime/gateway");

  const server = createServer();
  const app = next({ dev, port, hostname: "localhost", httpServer: server });
  const handle = app.getRequestHandler();
  await app.prepare();
  server.on("request", (req, res) => {
    void handle(req, res);
  });

  const base = getOrdersDeps();
  attachGateway(
    server,
    {
      sessions: base.sessions,
      users: base.users,
      engine: base.engine,
      hasGps: (companyId) => hasFeature(companyId, "gps"),
    },
    { appUrl: getEnv().APP_URL },
  );

  server.listen(port, () => {
    console.log(`Ready on port ${port} (${dev ? "development" : "production"})`);
  });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});