import { z } from "zod";
import { missingSecrets } from "../server/integrations/registry";

const providerMode = z.enum(["stub", "live"]);

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must start with postgresql://"),
    REDIS_URL: z.string().regex(/^rediss?:\/\//, "must start with redis:// or rediss://"),
    APP_URL: z.url(),
    SESSION_SECRET: z.string().min(32, "must be at least 32 characters"),
    SOCKET_PORT: z.coerce.number().int().min(1).max(65535).default(4001),
    SOCKET_CORS_ORIGIN: z.string().min(1).default("http://localhost:3000"),
    SMS_PROVIDER: providerMode.default("stub"),
    EMAIL_PROVIDER: providerMode.default("stub"),
    TELEGRAM_PROVIDER: providerMode.default("stub"),
    PUSH_PROVIDER: providerMode.default("stub"),
    PUSH_VAPID_PUBLIC_KEY: z.string().optional(),
    PUSH_VAPID_PRIVATE_KEY: z.string().optional(),
    PUSH_VAPID_SUBJECT: z.string().optional(),
    TELEGRAM_WEBHOOK_SECRET: z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,256}$/, "must be 16-256 characters: A-Z a-z 0-9 _ -")
      .optional(),
    ROUTING_PROVIDER: providerMode.default("stub"),
    STORAGE_PROVIDER: providerMode.default("stub"),
    TELEGRAM_BOT_TOKEN: z.string().min(1).optional(),
  })
  .superRefine((value, ctx) => {
    for (const { name, modeVar } of missingSecrets(value, value.NODE_ENV === "production")) {
      ctx.addIssue({ code: "custom", path: [name], message: `is required when ${modeVar}=live` });
    }
  });

export type Env = z.infer<typeof envSchema>;
export type EnvSource = Readonly<Record<string, string | undefined>>;

// Empty strings (for example "TELEGRAM_BOT_TOKEN=" copied from .env.example) count as unset.
export function parseEnv(source: EnvSource): Env {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== "") {
      cleaned[key] = value;
    }
  }

  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => {
      const name = issue.path.map(String).join(".");
      return `- ${name === "" ? "(root)" : name}: ${issue.message}`;
    });
    throw new Error(`Invalid environment variables:\n${lines.join("\n")}`);
  }
  return result.data;
}

let cached: Env | undefined;

export function getEnv(): Env {
  if (cached === undefined) {
    cached = parseEnv(process.env);
  }
  return cached;
}

export function resetEnvCacheForTests(): void {
  cached = undefined;
}