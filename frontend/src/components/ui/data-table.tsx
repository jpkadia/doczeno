"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, X, FileSpreadsheet } from "lucide-react";
import { toast } from "sonner";

export interface ColumnDef<T> {
  key: string;
  header: React.ReactNode;
  cell?: (row: T) => React.ReactNode;
  accessorFn?: (row: T) => string | number | undefined | null;
  sortable?: boolean;
  className?: string;
  headerClassName?: string;
}

export interface DataTableProps<T> {
  columns: ColumnDef<T>[];
  data: T[];
  searchPlaceholder?: string;
  searchFilter?: (item: T, query: string) => boolean;
  pageSize?: number;
  pageSizeOptions?: number[];
  toolbarExtra?: React.ReactNode;
  emptyMessage?: string;
  exportFileName?: string;
  enableExportExcel?: boolean;
}

const DataTablesResponsiveInner = dynamic(
  () =>
    import("./datatables-responsive-inner").then(
      (mod) => mod.DataTablesResponsiveInner
    ),
  {
    ssr: false,
    loading: () => (
      <div className="py-10 text-center text-xs text-slate-400">
        Loading table...
      </div>
    ),
  }
) as <T extends Record<string, any>>(props: {
  columns: ColumnDef<T>[];
  data: T[];
  pageSize: number;
  pageSizeOptions: number[];
  emptyMessage: string;
}) => React.ReactElement;

export function DataTable<T extends Record<string, any>>({
  columns,
  data,
  searchPlaceholder = "Search records...",
  searchFilter,
  pageSize = 10,
  pageSizeOptions = [5, 10, 20, 50],
  toolbarExtra,
  emptyMessage = "No records found.",
  exportFileName = "table_data",
  enableExportExcel = true,
}: DataTableProps<T>) {
  const [searchQuery, setSearchQuery] = React.useState("");

  // Search filter across all columns (including responsive-hidden columns)
  const filteredData = React.useMemo(() => {
    if (!searchQuery.trim()) return data;
    const q = searchQuery.toLowerCase().trim();

    if (searchFilter) {
      return data.filter((item) => searchFilter(item, q));
    }

    return data.filter((item) => {
      return columns.some((col) => {
        let val: any;
        if (col.accessorFn) {
          val = col.accessorFn(item);
        } else if (col.key in item) {
          val = item[col.key];
        }
        if (val === null || val === undefined) return false;
        return String(val).toLowerCase().includes(q);
      });
    });
  }, [data, searchQuery, searchFilter, columns]);

  // Excel (UTF-8 CSV) Export Generator
  const handleExportExcel = () => {
    try {
      if (!filteredData || filteredData.length === 0) {
        toast.error("No data available to export.");
        return;
      }

      const exportableColumns = columns.filter((col) => {
        const key = col.key.toLowerCase();
        return key !== "actions" && key !== "action" && key !== "select" && key !== "operations";
      });

      if (exportableColumns.length === 0) {
        toast.error("No exportable columns found.");
        return;
      }

      const headers = exportableColumns.map((col) => {
        if (typeof col.header === "string") return col.header;
        return col.key
          .replace(/([A-Z])/g, " $1")
          .replace(/^./, (str) => str.toUpperCase())
          .trim();
      });

      const rows = filteredData.map((row) => {
        return exportableColumns.map((col) => {
          let val: any;
          if (col.accessorFn) {
            val = col.accessorFn(row);
          } else if (col.key in row) {
            val = row[col.key];
          }

          if (val === null || val === undefined) return "";
          if (val instanceof Date) return val.toLocaleDateString("en-IN");
          if (typeof val === "boolean") return val ? "Yes" : "No";
          if (typeof val === "object") return "";
          return String(val);
        });
      });

      const escapeCsvField = (field: string) => {
        const str = String(field);
        if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
          return `"${str.replace(/"/g, '""')}"`;
        }
        return `"${str}"`;
      };

      const csvContent =
        "\uFEFF" +
        [
          headers.map(escapeCsvField).join(","),
          ...rows.map((r) => r.map(escapeCsvField).join(",")),
        ].join("\r\n");

      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeFileName = (exportFileName || "export")
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "_");
      const dateStr = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.setAttribute("download", `${safeFileName}_${dateStr}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      toast.success("Excel sheet downloaded successfully!");
    } catch (err) {
      console.error("Export error:", err);
      toast.error("Failed to export Excel. Please try again.");
    }
  };

  return (
    <div className="space-y-3.5 w-full">
      {/* Toolbar: Global Search & Additional Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <Input
            placeholder={searchPlaceholder}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 pr-8 h-9 text-xs bg-white border-slate-200 rounded-lg shadow-none focus-visible:ring-2 focus-visible:ring-[#1a76d1]/25 focus-visible:border-[#1a76d1]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {toolbarExtra}
          {enableExportExcel && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportExcel}
              disabled={filteredData.length === 0}
              className="h-9 px-3 text-xs font-semibold rounded-lg border-slate-200 hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 shadow-2xs transition-all active:scale-95 cursor-pointer"
              title="Download table data in Excel format"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
              <span>Export Excel</span>
            </Button>
          )}
        </div>
      </div>

      {/* Official DataTables React + Responsive Container (Zero Horizontal Scroll) */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <DataTablesResponsiveInner
          columns={columns}
          data={filteredData}
          pageSize={pageSize}
          pageSizeOptions={pageSizeOptions}
          emptyMessage={emptyMessage}
        />
      </div>
    </div>
  );
}
