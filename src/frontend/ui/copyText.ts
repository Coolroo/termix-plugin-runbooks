/**
 * Puts `text` on the clipboard: the one copy path every Copy in Runbooks
 * takes, in a frame and on a phone alike. Rejects when there is no clipboard
 * here (an insecure page) or the browser refuses the write.
 */
export function copyText(text: string): Promise<void> {
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (!clipboard) return Promise.reject(new Error("No clipboard"));
  return clipboard.writeText(text);
}
