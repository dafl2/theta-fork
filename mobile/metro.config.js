// Learn more https://docs.expo.dev/guides/customizing-metro
const fs = require("fs");
const path = require("path");
const { getSentryExpoConfig } = require("@sentry/react-native/metro");

// Expo's default config plus the debug ids that tie a bundle to its source map in Sentry.
const config = getSentryExpoConfig(__dirname);

/**
 * ONE SOURCE, NOT A COPY. The emoji catalog and its Danish search
 * (next-app/lib/standard-emojis.ts, lib/data/emoji.json, lib/emoji/categories.ts)
 * are dependency-free, so the app imports them from the web app instead of
 * keeping a duplicate that could drift. Metro only reads files under its watch
 * folders; this adds next-app/lib and nothing more. EAS builds from a clone of
 * the whole repo (requireCommit), so the files are there too.
 */
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, "../next-app/lib")];
/**
 * Those files' own packages come from the app: a message file written in JSX
 * (next-app/lib/i18n/messages/dms.tsx) needs `react/jsx-runtime`, and the
 * web's node_modules is outside the watch folders, so Metro could not find it
 * there and the bundle failed. One React, the app's.
 */
config.resolver.nodeModulesPaths = [...(config.resolver.nodeModulesPaths ?? []), path.resolve(__dirname, "node_modules")];

/**
 * On Android the chat list's keyboard hook gets its events through
 * src/dm/chatKeyboardEvents.ts, which leaves out a Modal's (OSO-1180).
 */
const chatKeyboard = path.join("react-native-keyboard-controller", "src", "components", "KeyboardChatScrollView", "useChatKeyboard");
// Loud, not silent, when an upgrade moves the hook or what it imports.
const chatKeyboardSource = fs.readFileSync(require.resolve(`${chatKeyboard}/index.ts`), "utf8");
if (!chatKeyboardSource.includes('import { useKeyboardHandler } from "../../../hooks";'))
  throw new Error("metro.config.js: react-native-keyboard-controller's useChatKeyboard changed; check src/dm/chatKeyboardEvents.ts still applies (OSO-1180)");
const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) =>
  platform === "android" && moduleName === "../../../hooks" && context.originModulePath.includes(chatKeyboard)
    ? { type: "sourceFile", filePath: path.resolve(__dirname, "src/dm/chatKeyboardEvents.ts") }
    : (resolveRequest ?? context.resolveRequest)(context, moduleName, platform);

module.exports = config;
