export interface Column {
  name: string;
  type: string;
  isPk?: boolean;
  isFk?: boolean;
  refTable?: string | null;
  nullable?: boolean;
  unique?: boolean;
  autoIncrement?: boolean;
}

export interface Table {
  id?: string;
  uid?: string;
  name: string;
  columns: Column[];
  isJunction?: boolean;
  isInheritance?: boolean;
}

export interface Relationship {
  id: string;
  fromTable: string;
  fromCol: string;
  toTable: string;
  toCol: string;
  cardinality: string;
}

export interface DatabaseProblem {
  line: number;
  message: string;
  type?: 'error' | 'warning';
}

export interface DatabaseSchema {
  tables: Record<string, Table>;
  relationships: Relationship[];
  warnings?: DatabaseProblem[];
  hasDdlModifications?: boolean;
}
