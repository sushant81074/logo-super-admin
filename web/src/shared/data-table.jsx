import { EmptyState } from "@/ui/empty-state";
import { Pager } from "@/ui/pager";
import { LoadingOverlay } from "@/ui/spinner-overlay";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/ui/table";
import { cn } from "@/lib/utils";

/**
 * columns: [{ key, header, cell: (row) => node, className }]
 * Pass `pager` ({ page, hasNext, hasPrev, setPage }) for paged lists.
 */
export function DataTable({ columns, rows = [], loading, empty = "Nothing here yet", rowKey = (row, i) => row._id ?? i, onRowClick, pager }) {
  return (
    <div className="space-y-3">
      <LoadingOverlay loading={loading} className="min-h-32">
        {rows.length === 0 && !loading ? (
          <EmptyState title={empty} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((column) => (
                  <TableHead key={column.key} className={cn("whitespace-nowrap", column.className)}>
                    {column.header}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => (
                <TableRow
                  key={rowKey(row, index)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={onRowClick ? "cursor-pointer" : undefined}
                >
                  {columns.map((column) => (
                    <TableCell key={column.key} className={column.className}>
                      {column.cell ? column.cell(row, index) : row[column.key]}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </LoadingOverlay>
      {pager && (rows.length > 0 || pager.page > 1) && <Pager page={pager.page} hasNext={pager.hasNext} hasPrev={pager.hasPrev} onChange={pager.setPage} />}
    </div>
  );
}
