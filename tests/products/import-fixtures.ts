/**
 * Planilha de cadastro de produtos (modelo 1.0) montada em memória, com a estrutura conferida pelo importador (aba de
 * mapa, cabeçalhos e rótulos dos pacotes). Usada pelos testes unitários e pelos de banco da importação.
 */
import { referenceCatalogIndex } from "@/server/products/catalog";
import { EQUIPMENT, IMPLEMENTATION, MAP_SHEET, MODULES, PACKAGES, PRODUCTS, TEMPLATE_VERSION, columnIndex } from "@/server/products/import/layout";
import type { CellValue, SheetData, WorkbookData } from "@/server/products/import/types";

export class Sheet {
  readonly data: WorkbookData = { sheets: {}, date1904: false };

  constructor(catalogVersion: string = referenceCatalogIndex().catalog.catalogVersion) {
    this.put(MAP_SHEET, 1, "B", TEMPLATE_VERSION);
    this.put(MAP_SHEET, 1, "D", catalogVersion);
    for (const layout of [PRODUCTS, EQUIPMENT, IMPLEMENTATION, MODULES]) {
      for (const { col, header } of Object.values(layout.columns)) this.put(layout.sheet, layout.headerRow, col, header);
    }
    for (const r of Object.values(PACKAGES.rows)) this.put(PACKAGES.sheet, r.row, PACKAGES.labelCol, r.label);
    this.put(PACKAGES.sheet, PACKAGES.matrixHeaderRow, PACKAGES.labelCol, PACKAGES.matrixHeader);
  }

  put(sheet: string, row: number, col: string, value: CellValue): this {
    const s: SheetData = (this.data.sheets[sheet] ??= { rows: [] });
    (s.rows[row - 1] ??= [])[columnIndex(col)] = value;
    return this;
  }

  row<K extends string>(layout: { sheet: string; columns: Record<K, { col: string }> }, row: number, values: Partial<Record<K, CellValue>>): this {
    for (const [key, value] of Object.entries(values) as [K, CellValue][]) this.put(layout.sheet, row, layout.columns[key].col, value);
    return this;
  }

  product(row: number, values: Partial<Record<keyof typeof PRODUCTS.columns, CellValue>> = {}): this {
    return this.row(PRODUCTS, row, {
      code: "ERP-WEB",
      name: "ERP Web",
      category: "ERP",
      billing: "Setup + recorrente",
      setup: 1500,
      monthly: 350,
      hardware: 0,
      commissionSetup: 0.1,
      commissionMonthly: 0.05,
      commissionInstallment: 1,
      commissionHardware: 0,
      nature: "Software",
      ...values,
    });
  }

  /** Pacote na coluna, com os módulos marcados (a coluna A da matriz recebe os códigos). */
  pkg(col: string, values: Partial<Record<keyof typeof PACKAGES.rows, CellValue>>, units: string[]): this {
    for (const [key, value] of Object.entries(values) as [keyof typeof PACKAGES.rows, CellValue][]) this.put(PACKAGES.sheet, PACKAGES.rows[key].row, col, value);
    units.forEach((code, i) => {
      const row = PACKAGES.matrixFirstRow + i;
      this.put(PACKAGES.sheet, row, PACKAGES.labelCol, code).put(PACKAGES.sheet, row, col, "X");
    });
    return this;
  }
}
