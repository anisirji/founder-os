/**
 * electron-builder config — Apple Silicon DMG.
 *
 * Default (no env): ad-hoc signed ("-"), no hardened runtime, no notarization (DECISIONS §1).
 * Developer ID signing turns on when CSC_LINK (+ CSC_KEY_PASSWORD) or CSC_NAME is set.
 * Notarization additionally needs APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID,
 * or APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER.
 *
 * @type {import('electron-builder').Configuration}
 */
const env = process.env;
const signing = Boolean(env.CSC_LINK || env.CSC_NAME);
const notarize =
  signing &&
  Boolean(
    (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) ||
    (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER),
  );

module.exports = {
  appId: 'com.founderos.app',
  productName: 'Founder OS',
  copyright: 'Copyright © 2026 Ani',
  directories: { output: 'dist', buildResources: 'build' },
  files: [
    'out/**',
    'resources/**',
    'package.json',
    '!**/*.map',
    // the MCP stdio shim ships outside the asar (extraResources below), not twice
    '!out/mcp/**',
    // tray template images ship as real files (extraResources below)
    '!resources/tray/**',
    // ship only the arm64 N-API prebuild of better-sqlite3 (no C sources, no other platforms)
    '!node_modules/better-sqlite3/{deps,src,binding.gyp}',
    '!node_modules/better-sqlite3/prebuilds/{win32,linux,linuxmusl}-*.node',
    '!node_modules/better-sqlite3/prebuilds/darwin-x64.node',
  ],
  // MCP stdio shim for Claude Desktop & co. (core/mcp, built by scripts/build-mcp-shim.mjs). It runs under the
  // app binary with ELECTRON_RUN_AS_NODE=1, so it must be a real file: Contents/Resources/mcp/founder-os-mcp.cjs.
  extraResources: [
    { from: 'out/mcp/founder-os-mcp.cjs', to: 'mcp/founder-os-mcp.cjs' },
    // Same file under the pre-rename name, so a client config written for "ani-os-mcp.cjs" only needs the app path updated.
    { from: 'out/mcp/founder-os-mcp.cjs', to: 'mcp/ani-os-mcp.cjs' },
    // menu-bar template icon (16 px + @2x), loaded from process.resourcesPath/tray when packaged
    { from: 'resources/tray', to: 'tray' },
  ],
  asar: true,
  // better-sqlite3 13 ships N-API prebuilds (ABI-stable across Node and Electron) — nothing to compile.
  npmRebuild: false,
  asarUnpack: ['**/*.node'],
  electronLanguages: ['en'],
  mac: {
    target: [{ target: 'dmg', arch: ['arm64'] }],
    category: 'public.app-category.productivity',
    // App icon: "day ring + check" set from worktree/icon (build/icon.icns → Contents/Resources/icon.icns).
    icon: 'build/icon.icns',
    minimumSystemVersion: '13.0',
    identity: signing ? undefined : '-',
    hardenedRuntime: signing,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize,
    extendInfo: {
      NSMicrophoneUsageDescription: 'Founder OS records voice notes you start yourself.',
      // Menu-bar app that also shows a Dock icon while its window is open.
      LSUIElement: false,
    },
  },
  // productName drives the .app name, the DMG name (Founder OS-<ver>-arm64.dmg) and the Keychain item
  // ("Founder OS Safe Storage"). appId (bundle id) was com.ani.anios before the rename (DECISIONS 27).
  dmg: {
    artifactName: '${productName}-${version}-${arch}.${ext}',
    writeUpdateInfo: false,
  },
};
