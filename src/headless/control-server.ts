import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { chmod, lstat, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import type { Socket } from "node:net";
import type { CentralAuthState } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { CentralAuthManager } from "../main/central-auth-manager";
import { readBodyWithin } from "../main/http-body";
import type { HeadlessHost } from "./host-stub";

const MAX_BODY_BYTES = 4096;
const MAX_EMAIL_LENGTH = 254;
const DEFAULT_SERVER_NAME = "Hadam";

export interface ControlServerOptions {
  version: string;
  centralAuth: Pick<
    CentralAuthManager,
    | "getState"
    | "requestEmailCode"
    | "cancelCompanySignIn"
    | "verifyEmailCode"
    | "hasSession"
    | "retry"
    | "canPersistSession"
    | "redeemServerClaim"
    | "logout"
  >;
  host: HeadlessHost;
  onError: (message: string, error: unknown) => void;
}

interface Answer {
  status: number;
  lines: Record<string, string | number>;
}

export interface ControlServer {
  listen(socketPath: string): Promise<void>;
  listenTcp(port: number): Promise<void>;
  close(): Promise<void>;
}

function failure(status: number, error: string, message: string | null = null): Answer {
  return { status, lines: message === null ? { error } : { error, message } };
}

function formatLines(lines: Answer["lines"]): string {
  return Object.entries(lines)
    .map(([key, value]) => `${key}=${String(value).replace(/[\r\n]+/gu, " ")}\n`)
    .join("");
}

export function createControlServer(options: ControlServerOptions): ControlServer {
  const sockets = new Set<Socket>();
  let server: Server | null = null;

  const status = (): Answer => {
    const account = options.centralAuth.getState();
    const host = options.host.getStatus();
    return {
      status: 200,
      lines: {
        version: options.version,
        account: account.status,
        email: account.status === "signed_in" ? account.user.email : "",
        server: host.phase,
        server_name: host.serverName ?? "",
        server_message: host.message ?? "",
      },
    };
  };

  const startLogin = async (email: string): Promise<Answer> => {
    const normalized = email.trim();
    if (!normalized.includes("@") || normalized.length > MAX_EMAIL_LENGTH) return failure(400, "invalid_email");
    if (options.centralAuth.getState().status === "signed_in") return failure(409, "signed_in");
    const state = await Effect.runPromise(options.centralAuth.requestEmailCode(normalized));
    if (state.status === "code_sent" && !state.issue) {
      return { status: 200, lines: { challenge: state.challengeId, expires_at: state.expiresAt } };
    }
    return issueFailure(state);
  };

  const verifyLogin = async (challenge: string, code: string): Promise<Answer> => {
    if (!challenge.trim() || !code.trim()) return failure(400, "invalid_request");
    if (options.centralAuth.getState().status === "signed_in") return failure(409, "signed_in");
    const state = await Effect.runPromise(options.centralAuth.verifyEmailCode(challenge.trim(), code.trim()));
    return state.status === "signed_in" ? status() : issueFailure(state);
  };

  const route = async (method: string | undefined, url: string | undefined, body: URLSearchParams): Promise<Answer> => {
    const path = url?.split("?")[0] ?? "";
    switch (`${method ?? ""} ${path}`) {
      case "GET /v1/status":
        return status();
      case "POST /v1/login/start":
        return startLogin(body.get("email") ?? "");
      case "POST /v1/login/verify":
        return verifyLogin(body.get("challenge") ?? "", body.get("code") ?? "");
      case "POST /v1/logout":
        await Effect.runPromise(options.centralAuth.logout());
        return status();
      default:
        return failure(404, "not_found");
    }
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    let answer: Answer;
    try {
      const raw = await readBodyWithin(request, MAX_BODY_BYTES);
      const body = new URLSearchParams(raw?.toString("utf8") ?? "");
      answer = await route(request.method, request.url, body);
    } catch (error) {
      options.onError("A control request failed.", error);
      answer = failure(400, "failed", error instanceof Error ? error.message : null);
    }
    response.writeHead(answer.status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    response.end(formatLines(answer.lines));
  };

  const make = (): Server => {
    const instance = createServer((request, response) => void handle(request, response));
    instance.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    return instance;
  };

  const listenOn = (path: string): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const instance = make();
      instance.once("error", reject);
      instance.listen(path, () => {
        instance.removeListener("error", reject);
        resolve();
      });
      server = instance;
    });

  return {
    listen: async (socketPath) => {
      const directory = await lstat(dirname(socketPath));
      const uid = process.getuid?.();
      if (!directory.isDirectory() || directory.uid !== uid || (directory.mode & 0o077) !== 0) {
        throw new Error("The control socket directory must be a private directory of the service user.");
      }
      const existing = await lstat(socketPath).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (existing && !existing.isSocket()) throw new Error("The control socket path holds another file.");
      if (existing) await unlink(socketPath);
      await listenOn(socketPath);
      await chmod(socketPath, 0o600);
    },
    listenTcp: (port) =>
      new Promise<void>((resolve, reject) => {
        const instance = make();
        instance.once("error", reject);
        instance.listen(port, "127.0.0.1", () => {
          instance.removeListener("error", reject);
          resolve();
        });
        server = instance;
      }),
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        sockets.clear();
        const instance = server;
        server = null;
        if (!instance) return resolve();
        instance.close(() => resolve());
      }),
  };
}

function issueFailure(state: CentralAuthState): Answer {
  if ((state.status === "code_sent" || state.status === "error") && state.issue) {
    return failure(state.status === "error" ? 502 : 400, state.issue.code, state.issue.message);
  }
  return failure(409, `account_${state.status}`);
}

export const CONTROL_DEFAULT_NAME = DEFAULT_SERVER_NAME;