declare module "qrcode-generator" {
  export default function qrcode(typeNumber: number, errorCorrectionLevel: "L" | "M" | "Q" | "H"): {
    addData(data: string): void;
    make(): void;
    getModuleCount(): number;
    isDark(row: number, column: number): boolean;
  };
}
