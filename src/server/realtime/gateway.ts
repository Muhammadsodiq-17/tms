import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { requirePermission, type GuardDeps } from "@/server/auth/guards";
import { setPublisher } from "./bus";

export interface GatewayDeps extends GuardDeps {
  hasGps(companyId: string): Promise<boolean>;
}

export interface GatewayOptions {
  appUrl: string;
  revalidateMs?: number;
}

export const companyRoom = (companyId: string): string => `company:${companyId}`;

/** Returns the company of the session cookie, or null when this user may not see vehicle positions. */
export async function authorizeSocket(
  cookieHeader: string | undefined,
  deps: GatewayDeps,
  appUrl: string,
): Promise<string | null> {
  try {
    const request = new Request(appUrl, { headers: { cookie: cookieHeader ?? "" } });
    const ctx = await requirePermission("VEHICLES", "VIEW")(request, deps);
    if (ctx.role === "DRIVER") return null;
    return (await deps.hasGps(ctx.companyId)) ? ctx.companyId : null;
  } catch {
    return null;
  }
}

export function attachGateway(server: HttpServer, deps: GatewayDeps, options: GatewayOptions): Server {
  const origin = new URL(options.appUrl).origin;
  const io = new Server(server, {
    serveClient: false,
    destroyUpgrade: false, // Next's development websocket shares this server
    allowRequest: (req, callback) => {
      const sent = req.headers.origin;
      callback(null, sent === undefined || sent === origin);
    },
  });

  io.use((socket, next) => {
    void authorizeSocket(socket.handshake.headers.cookie, deps, options.appUrl).then((companyId) => {
      if (companyId === null) {
        next(new Error("UNAUTHORIZED"));
        return;
      }
      socket.data.companyId = companyId;
      next();
    });
  });

  io.on("connection", (socket) => {
    const companyId = socket.data.companyId as string;
    void socket.join(companyRoom(companyId));
    // Logout, blocking, permission changes and add-on expiry must also cut open sockets.
    const timer = setInterval(() => {
      void authorizeSocket(socket.handshake.headers.cookie, deps, options.appUrl).then((current) => {
        if (current !== companyId) socket.disconnect(true);
      });
    }, options.revalidateMs ?? 60_000);
    socket.on("disconnect", () => clearInterval(timer));
  });

  setPublisher((companyId, positions) => {
    io.to(companyRoom(companyId)).emit("positions", positions);
  });
  return io;
}