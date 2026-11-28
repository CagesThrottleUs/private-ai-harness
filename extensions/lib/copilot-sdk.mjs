// Shared by the harness's Copilot CLI extensions. Not an extension itself:
// Copilot only loads extensions/<name>/extension.mjs.

// Copilot CLI 1.0.113 renamed the bundled SDK alias from @github to @microsoft
// without keeping the old name, so accept either.
const SDK_EXTENSION_SPECIFIERS = ["@microsoft/copilot-sdk/extension", "@github/copilot-sdk/extension"];

export function resolveSdkExtension() {
  for (const specifier of SDK_EXTENSION_SPECIFIERS) {
    try { return import.meta.resolve(specifier); } catch { /* try the next alias */ }
  }
  throw new Error(`Copilot SDK not found under ${SDK_EXTENSION_SPECIFIERS.join(" or ")}`);
}

export function detectCliVersion() {
  try {
    return resolveSdkExtension().match(/\/(\d+\.\d+\.\d+[^/]*)\/copilot-sdk\//)?.[1] ?? "unknown";
  } catch { return "unknown"; }
}

export async function loadJoinSession() {
  return (await import(resolveSdkExtension())).joinSession;
}
