export function isDraftShortcut(event: import('react').KeyboardEvent): boolean {
  return !event.nativeEvent.isComposing && !event.defaultPrevented && (event.metaKey || event.ctrlKey)
    && event.key.toLowerCase() === 's' && !event.altKey && !event.shiftKey
}
