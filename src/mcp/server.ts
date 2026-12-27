import { Router, type NextFunction, type Request, type Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { authenticateByToken, type AuthUser } from "../services/auth.service.js";
import { ERROR_CODES } from "../services/constants.js";
import { AppError } from "../services/errors.js";
import { registerTwiggyTools } from "./tools.js";

export function createMcpServer(user: AuthUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });
  registerTwiggyTools(server, user);
  return server;
}

// MCP requires an Authorization: Bearer <token> header (401 otherwise; never cookies alone).
async function requireBearerAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    throw new AppError(401, ERROR_CODES.UNAUTHORIZED, "Bearer token required for /mcp.");
  }
  const rawToken = authHeader.slice(7).trim();
  const user = await authenticateByToken(rawToken);
  if (!user) {
    throw new AppError(401, ERROR_CODES.UNAUTHORIZED, "Invalid bearer token.");
  }
  req.user = user;
  next();
}

export const mcpRouter = Router();

mcpRouter.use(requireBearerAuth);

mcpRouter.post("/", async (req, res) => {
  const server = createMcpServer(req.user!);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

const methodNotAllowed = (_req: Request, res: Response) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed in stateless MCP mode." },
    id: null,
  });
};

mcpRouter.get("/", methodNotAllowed);
mcpRouter.delete("/", methodNotAllowed);
