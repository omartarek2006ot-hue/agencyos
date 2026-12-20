import "server-only";
import { google } from "./google";
import { meta } from "./meta";
import { tiktok } from "./tiktok";
import type { Connector, Platform } from "./types";

const connectors: Record<Platform, Connector> = { meta, google, tiktok };

export function connectorFor(platform: Platform): Connector {
  return connectors[platform];
}
