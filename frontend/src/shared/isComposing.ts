// Some IMEs report 229 on the final keydown after compositionend.
export function isComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}
