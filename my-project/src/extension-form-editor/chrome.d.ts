/** Minimal Chrome MV3 typings for the form-editor iframe bundle. */
interface ChromeRuntime {
  sendMessage: (
    message: unknown,
    responseCallback?: (response: unknown) => void,
  ) => void
  lastError?: { message?: string }
}

interface ChromeTabs {
  create?: (createProperties: { url: string }) => void
}

declare const chrome: {
  runtime: ChromeRuntime
  tabs?: ChromeTabs
}
