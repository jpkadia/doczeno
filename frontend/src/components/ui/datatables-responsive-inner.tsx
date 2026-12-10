"use client";

import * as React from "react";
import DTReact, { DataTableRef } from "datatables.net-react";
import DT from "datatables.net-dt";
import "datatables.net-responsive-dt";
import "datatables.net-dt/css/dataTables.dataTables.min.css";
import "datatables.net-responsive-dt/css/responsive.dataTables.min.css";
import { cn } from "@/lib/utils";
import type { ColumnDef } from "./data-table";

// Register DataTables core once on client (via helper so ESLint rules-of-hooks doesn't confuse .use() with React.use)
const attachDataTablesCore = DTReact.use;
attachDataTablesCore(DT);

interface DataTablesResponsiveInnerProps<T> {
  columns: ColumnDef<T>[];
  data: T[];
  pageSize: number;
  pageSizeOptions: number[];
  emptyMessage: string;
}

interface DataTableCellContextValue<T = any> {
  columnsByKey: Record<string, ColumnDef<T>>;
  rowsByKey: Record<string, T>;
}

const DataTableCellContext = React.createContext<DataTableCellContextValue>({
  columnsByKey: {},
  rowsByKey: {},
});

function DynamicDataTableCell({
  colKey,
  rowKey,
  fallbackRow,
}: {
  colKey: string;
  rowKey: string;
  fallbackRow: any;
}) {
  const { columnsByKey, rowsByKey } = React.useContext(DataTableCellContext);
  const col = columnsByKey[colKey];
  const row = rowsByKey[rowKey] ?? fallbackRow;

  if (!col) return null;

  const rendered = col.cell
    ? col.cell(row)
    : col.accessorFn
    ? col.accessorFn(row)
    : row?.[col.key] ?? "—";

  return React.isValidElement(rendered) ? (
    rendered
  ) : (
    <span>
      {rendered === null || rendered === undefined || rendered === ""
        ? "—"
        : String(rendered)}
    </span>
  );
}

function getStableRowKey(row: any, idx: number): string {
  if (row && (row.id !== undefined || row._id !== undefined)) {
    return String(row.id ?? row._id);
  }
  if (row && row.sessionId) {
    return String(row.sessionId);
  }
  return `__row_${idx}`;
}

export function DataTablesResponsiveInner<T extends Record<string, any>>({
  columns,
  data,
  pageSize,
  pageSizeOptions,
  emptyMessage,
}: DataTablesResponsiveInnerProps<T>) {
  const dtRef = React.useRef<DataTableRef | null>(null);

  const columnsSignature = React.useMemo(
    () => columns.map((c) => c.key).join("|"),
    [columns]
  );

  // Keyed rows & columns for instant, flicker-free React Context updates inside portals & child rows
  const { columnsByKey, rowsByKey, rowKeysSignature, wrappedRows } = React.useMemo(() => {
    const colMap: Record<string, ColumnDef<T>> = {};
    for (const c of columns) {
      colMap[c.key] = c;
    }
    const rowMap: Record<string, T> = {};
    const keys: string[] = [];
    const wrapped: Array<T & { __dtRowKey: string }> = [];

    data.forEach((row, idx) => {
      const k = getStableRowKey(row, idx);
      rowMap[k] = row;
      keys.push(k);
      wrapped.push({ ...row, __dtRowKey: k });
    });

    return {
      columnsByKey: colMap,
      rowsByKey: rowMap,
      rowKeysSignature: keys.join("|"),
      wrappedRows: wrapped,
    };
  }, [columns, data]);

  // Keep refs so DataTables' internal slots & sort handlers always read freshest state
  const columnsByKeyRef = React.useRef(columnsByKey);
  const rowsByKeyRef = React.useRef(rowsByKey);
  columnsByKeyRef.current = columnsByKey;
  rowsByKeyRef.current = rowsByKey;

  // Only pass a new `data` array reference to DTReact when rows are actually added, removed, or reordered.
  // In-place updates (like Switch toggles, Discard, Save, status updates) update live via DataTableCellContext
  // without wiping open responsive child rows or destroying portals.
  const [tableData, setTableData] = React.useState(wrappedRows);
  const lastRowKeysSigRef = React.useRef(rowKeysSignature);

  React.useEffect(() => {
    if (lastRowKeysSigRef.current !== rowKeysSignature) {
      lastRowKeysSigRef.current = rowKeysSignature;
      setTableData(wrappedRows);
    }
  }, [rowKeysSignature, wrappedRows]);

  const dtColumns = React.useMemo(
    () =>
      columns.map((col, idx) => {
        const lowerKey = col.key.toLowerCase();
        const isActionCol =
          lowerKey === "actions" || lowerKey === "action" || lowerKey === "operations";
        return {
          name: col.key,
          data: null,
          title: typeof col.header === "string" ? col.header : col.key,
          orderable: col.sortable !== false,
          className: cn("align-middle", col.className),
          responsivePriority: idx === 0 ? 1 : isActionCol ? 2 : idx + 10,
        };
      }),
    // Only rebuild DT column definitions when column keys actually change
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnsSignature]
  );

  const slots = React.useMemo(() => {
    const map: Record<string, (cellData: any, type: string, row: any, meta: any) => any> = {};
    for (const col of columns) {
      const colKey = col.key;
      map[colKey] = (_cellData: any, type: string, row: any) => {
        const rowKey = row?.__dtRowKey || "";
        if (type === "display") {
          return (
            <DynamicDataTableCell
              colKey={colKey}
              rowKey={rowKey}
              fallbackRow={row}
            />
          );
        }
        const liveCol = columnsByKeyRef.current[colKey];
        const liveRow = (rowKey && rowsByKeyRef.current[rowKey]) || row;
        const raw = liveCol?.accessorFn
          ? liveCol.accessorFn(liveRow)
          : liveRow?.[colKey];
        if (raw === null || raw === undefined) return "";
        if (raw instanceof Date) return raw.getTime();
        return raw;
      };
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columnsSignature]);

  const dtOptions = React.useMemo(() => {
    const DTAny = DT as any;
    const renderer =
      DTAny?.Responsive?.renderer?.listHiddenNodes
        ? DTAny.Responsive.renderer.listHiddenNodes()
        : undefined;

    return {
      responsive: {
        details: {
          type: "inline",
          ...(renderer ? { renderer } : {}),
        },
      },
      autoWidth: false,
      scrollX: false,
      paging: true,
      pageLength: pageSize,
      lengthMenu: pageSizeOptions,
      searching: false,
      ordering: true,
      order: [],
      language: {
        emptyTable: emptyMessage,
        zeroRecords: emptyMessage,
        lengthMenu: "Rows per page: _MENU_",
        info: "Showing _START_ to _END_ of _TOTAL_ results",
        infoEmpty: "Showing 0 to 0 of 0 results",
        infoFiltered: "",
      },
      layout: {
        topStart: null,
        topEnd: null,
        bottomStart: ["info", "pageLength"],
        bottomEnd: "paging",
      },
    };
  }, [pageSize, pageSizeOptions, emptyMessage]);

  const contextValue = React.useMemo(
    () => ({ columnsByKey, rowsByKey }),
    [columnsByKey, rowsByKey]
  );

  return (
    <DataTableCellContext.Provider value={contextValue}>
      <div className="dt-doczeno-wrapper w-full overflow-x-hidden">
        <DTReact
          ref={dtRef}
          key={columnsSignature}
          data={tableData}
          columns={dtColumns}
          slots={slots}
          options={dtOptions as any}
          className="display dt-doczeno-table w-full text-xs"
        />
      </div>
    </DataTableCellContext.Provider>
  );
}
