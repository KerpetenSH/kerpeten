/** Whether `text` holds no control character, no character below a space. */
export function noControlCharacters(text: string): boolean {
  return ![...text].some((character) => character < " ");
}
