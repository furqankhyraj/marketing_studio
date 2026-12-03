// The parts of opentype.js 2 used by linkedin-image.ts (the package ships no types).
declare module "opentype.js" {
  export interface Path { commands: { type: "M" | "L" | "C" | "Q" | "Z"; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }[] }
  export interface Font {
    tables: Record<string, unknown>;
    getPath(text: string, x: number, y: number, fontSize: number, options?: { letterSpacing?: number }): Path;
    getAdvanceWidth(text: string, fontSize: number, options?: { letterSpacing?: number }): number;
  }
  const opentype: { parse(buffer: ArrayBuffer): Font };
  export default opentype;
}
