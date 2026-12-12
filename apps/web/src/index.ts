export const WEB_APP = "@arti/web" as const;

export { createApiClient } from "./lib/api-client";
export { buildStandaloneHtml, buildZipBytes } from "./lib/exporter";
export { filterBridgeEvent } from "./lib/preview-bridge";
export { STARTER_TEMPLATES } from "./lib/starter-templates";
