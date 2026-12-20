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

// Each module's id comes from its path in the repository, not from Metro's running count: one module added or removed
// renumbered every later one, so every file of the app's web pieces changed and an update over the air downloaded them
// all again for a few changed lines (2026-12-20: 2.6 MB, where the real change in the 3.2 MB shared piece was 6.9 KB).
// A 31-bit FNV-1a hash of the path (Metro's runtime keeps modules in a Map, so any id fits); a rare collision takes the
// next free number. The same tree builds the same ids on any computer: paths are relative to the repository.
const repository = path.join(__dirname, "..", "..");
config.serializer.createModuleIdFactory = () => {
  const ids = new Map();
  const taken = new Set();
  return (modulePath) => {
    const known = ids.get(modulePath);
    if (known !== undefined) return known;
    const key = path.relative(repository, modulePath).split(path.sep).join("/");
    let hash = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    let id = hash & 0x7fffffff;
    while (taken.has(id)) id = (id + 1) & 0x7fffffff;
    taken.add(id);
    ids.set(modulePath, id);
    return id;
  };
};

module.exports = config;
