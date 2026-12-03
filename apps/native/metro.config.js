// Expo's Metro config, with one change: React and React DOM come from this app for every module, the web app's
// (`apps/ui`, imported for its shared code) included. The web app has its own copy of React; a DOM component's bundle
// (`ToolBody.tsx`) took both, and hooks from one copy fail under the renderer of the other.
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const fromHere = path.join(__dirname, "index.ts");
const PINNED = new Set(["react", "react-dom"]);
const upstream = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest;
  if (PINNED.has(moduleName.split("/")[0]))
    return resolve({ ...context, originModulePath: fromHere }, moduleName, platform);
  return resolve(context, moduleName, platform);
};

module.exports = config;
