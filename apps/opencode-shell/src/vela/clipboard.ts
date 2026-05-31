type ClipboardNavigator = {
  clipboard?: {
    writeText?: (text: string) => Promise<void>
  }
}

type ClipboardDocument = {
  body?: {
    appendChild: (node: unknown) => unknown
    removeChild: (node: unknown) => unknown
  }
  createElement?: (tagName: "textarea") => {
    value: string
    style: Record<string, string>
    setAttribute: (name: string, value: string) => void
    focus: () => void
    select: () => void
  }
  execCommand?: (command: "copy") => boolean
}

type ClipboardTextarea = {
  value: string
  style: Record<string, string>
  setAttribute: (name: string, value: string) => void
  focus: () => void
  select: () => void
}

export async function copyTextToClipboard(
  text: string,
  env: { navigator?: ClipboardNavigator; document?: ClipboardDocument } = {},
): Promise<boolean> {
  const navigatorRef = (env.navigator ?? globalThis.navigator) as ClipboardNavigator | undefined
  try {
    if (navigatorRef?.clipboard?.writeText) {
      await navigatorRef.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the textarea path for browsers that require user activation differently.
  }

  const documentRef = (env.document ?? globalThis.document) as ClipboardDocument | undefined
  if (!documentRef?.body || !documentRef.createElement || !documentRef.execCommand) {
    return false
  }

  const textarea = documentRef.createElement("textarea") as ClipboardTextarea
  textarea.value = text
  textarea.setAttribute("readonly", "")
  textarea.style.position = "fixed"
  textarea.style.left = "-9999px"
  textarea.style.top = "0"

  documentRef.body.appendChild(textarea)
  try {
    textarea.focus()
    textarea.select()
    return documentRef.execCommand("copy")
  } finally {
    documentRef.body.removeChild(textarea)
  }
}
