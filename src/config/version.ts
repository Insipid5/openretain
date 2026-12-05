import pkg from "../../package.json";

/** The app's version: package.json is the one source (MCP serverInfo, the API, the changelog heading follow it). */
export const VERSION: string = pkg.version;
