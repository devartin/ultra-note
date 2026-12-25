/** "Sam" → "Sam’s workspace". */
export function workspaceNameFor(name: string): string {
  return `${name.trim().slice(0, 60)}’s workspace`;
}
