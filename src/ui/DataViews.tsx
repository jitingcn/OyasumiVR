import { computed, signal, split, View, type JSX } from "nsh";
import {
  DataTable as BaseDataTable,
  Editor as BaseEditor,
  type DataTableCell,
  type DataTableClasses,
  type DataTableColumn,
  type DataTableProps as BaseDataTableProps,
  type DataTableSelection,
  type DataTableSort,
  type EditorClasses,
  type EditorProps as BaseEditorProps,
  type EditorRef,
} from "nsh/base";
import { Area, Grid, Line, Plot, PlotAxis, type Curve, type Scale } from "nsh/base/plot";
import { EmptyState } from "./Badge";
import type { IconName } from "./Icon";

export type { DataTableCell, DataTableClasses, DataTableColumn, DataTableSelection, DataTableSort, EditorRef };

const defaultTableClasses: DataTableClasses = {
  root: "rounded-(--radius) border border-border bg-card overflow-hidden",
  header: "bg-surface-2 border-b border-border",
  groupCell: "px-3 text-(length:--type-xs) font-semibold text-muted-foreground border-b border-border",
  headerCell: "px-3 text-(length:--type-xs) font-semibold text-muted-foreground",
  headerContent: "flex-row items-center gap-1.5",
  headerCellSorted: "text-foreground",
  headerCellSelected: "bg-accent text-accent-foreground",
  sortIndicator: "items-center justify-center",
  sortAscending: "text-muted-foreground selected:text-primary",
  sortDescending: "text-muted-foreground selected:text-primary",
  resizeHandle: "bg-border",
  moveIndicator: "bg-primary",
  row: "border-b border-border/60 bg-card",
  rowOdd: "bg-surface-1",
  rowHover: "bg-accent/50",
  rowSelected: "bg-primary/15",
  rowActive: "bg-accent",
  cell: "px-3 text-(length:--type-sm) text-foreground",
  cellSelected: "bg-primary/20",
  cellActive: "bg-accent",
  cellColumnSelected: "bg-accent/40",
  rowHeader: "px-2 text-(length:--type-xs) font-mono tabular-nums text-muted-foreground bg-surface-1",
  rowHeaderHighlighted: "bg-accent text-foreground",
  rowHeaderCorner: "bg-surface-2 border-b border-border",
  fixedEdge: "bg-border",
  selectionFill: "bg-primary/15",
  selectionOutline: "border border-primary",
  empty: "p-6 items-center justify-center",
};

export type DataTableProps<T = Record<string, unknown>> = BaseDataTableProps<T> & {
  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: IconName;
};

/** Virtualized tabular view wrapping `nsh/base` `DataTable`. */
export function DataTable<T = Record<string, unknown>>(props: DataTableProps<T>) {
  const [own, rest] = split(props, ["classes", "empty", "emptyTitle", "emptyDescription", "emptyIcon", "class"]);
  const mergedClasses = computed<DataTableClasses>(() => ({
    ...defaultTableClasses,
    ...own.classes,
  }));

  return (
    <BaseDataTable
      {...rest}
      class={`w-full ${own.class ?? ""}`}
      classes={mergedClasses()}
      empty={
        own.empty ??
        (own.emptyTitle !== undefined ? (
          <EmptyState icon={own.emptyIcon ?? "list"} title={own.emptyTitle} description={own.emptyDescription} />
        ) : undefined)
      }
    />
  );
}

const defaultEditorClasses: EditorClasses = {
  gutter: "bg-surface-1 border-r border-border px-2",
  lineNumber: "font-mono text-(length:--type-xs) tabular-nums text-muted-foreground",
  activeLineNumber: "font-mono text-(length:--type-xs) font-semibold tabular-nums text-foreground",
  content: "bg-surface-0 px-3 py-2 text-foreground",
  activeLine: "bg-surface-2/60",
  selection: "bg-primary/25",
  caret: "bg-primary",
  matchingBracket: "border border-ring",
  indentGuide: "bg-border/60",
  placeholder: "text-muted-foreground",
  diagnosticError: "text-destructive",
  diagnosticWarning: "text-warning",
  diagnosticInfo: "text-info",
  diagnosticHint: "text-muted-foreground",
  completionMenu: "rounded-(--radius) border border-border bg-popover p-1 shadow-md",
  completionItem: "rounded-sm px-2 py-1 text-(length:--type-sm) text-popover-foreground",
  selectedCompletionItem: "bg-accent text-accent-foreground",
  completionMatch: "font-semibold text-primary",
  completionDetail: "text-(length:--type-xs) text-muted-foreground",
  completionKind: "text-(length:--type-xs) text-muted-foreground",
};

export type CodeEditorProps = BaseEditorProps;

/** Syntax-highlighted code editor wrapping `nsh/base` `Editor`. */
export function CodeEditor(props: CodeEditorProps) {
  const [own, rest] = split(props, ["classes", "class", "fontSize", "lineHeight", "lineNumbers"]);
  const mergedClasses = computed<EditorClasses>(() => ({
    ...defaultEditorClasses,
    ...own.classes,
  }));

  return (
    <BaseEditor
      {...rest}
      fontSize={own.fontSize ?? 13}
      lineHeight={own.lineHeight ?? 20}
      lineNumbers={own.lineNumbers ?? true}
      classes={mergedClasses()}
      class={`rounded-(--radius) border border-border bg-surface-0 overflow-hidden ${own.class ?? ""}`}
    />
  );
}

export type ChartSeriesTone =
  | "primary"
  | "info"
  | "success"
  | "warning"
  | "destructive"
  | "overlay-active"
  | "vrc-blue"
  | "vrc-green"
  | "vrc-orange"
  | "vrc-red";

const seriesToneClasses = {
  primary: { stroke: "stroke-primary", fill: "fill-primary/15", dot: "bg-primary" },
  info: { stroke: "stroke-info", fill: "fill-info/15", dot: "bg-info" },
  success: { stroke: "stroke-success", fill: "fill-success/15", dot: "bg-success" },
  warning: { stroke: "stroke-warning", fill: "fill-warning/15", dot: "bg-warning" },
  destructive: { stroke: "stroke-destructive", fill: "fill-destructive/15", dot: "bg-destructive" },
  "overlay-active": { stroke: "stroke-overlay-active", fill: "fill-overlay-active/15", dot: "bg-overlay-active" },
  "vrc-blue": { stroke: "stroke-vrc-blue", fill: "fill-vrc-blue/15", dot: "bg-vrc-blue" },
  "vrc-green": { stroke: "stroke-vrc-green", fill: "fill-vrc-green/15", dot: "bg-vrc-green" },
  "vrc-orange": { stroke: "stroke-vrc-orange", fill: "fill-vrc-orange/15", dot: "bg-vrc-orange" },
  "vrc-red": { stroke: "stroke-vrc-red", fill: "fill-vrc-red/15", dot: "bg-vrc-red" },
} satisfies Record<ChartSeriesTone, { stroke: string; fill: string; dot: string }>;

export interface LineChartSeries<T> {
  key: string;
  data?: T[];
  y: Extract<keyof T, string> | ((d: T, index: number) => number);
  tone?: ChartSeriesTone;
  area?: boolean;
  curve?: Curve;
  dot?: boolean;
}

export interface LineChartProps<T = Record<string, number>> {
  data: T[];
  x?: Extract<keyof T, string> | ((d: T, index: number) => number);
  y?: Extract<keyof T, string> | ((d: T, index: number) => number);
  series?: readonly LineChartSeries<T>[];
  xScale?: Scale | null;
  yScale?: Scale | null;
  curve?: Curve;
  area?: boolean;
  dot?: boolean;
  tone?: ChartSeriesTone;
  showGrid?: boolean;
  showAxes?: boolean;
  xTicks?: number;
  yTicks?: number;
  xFormat?: (value: number, index: number) => string;
  yFormat?: (value: number, index: number) => string;
  interactive?: boolean;
  accessibilityLabel?: string;
  onHoverChange?: (event: { index: number | null }) => void;
  renderTooltip?: (datum: T, index: number) => JSX.Element;
  testID?: string;
  class?: string;
}

/** Semantic line/area chart wrapping `nsh/base/plot` (`Plot`, `Line`, `Area`, `Grid`, `PlotAxis`). */
export function LineChart<T = Record<string, number>>(props: LineChartProps<T>) {
  const hoveredIndex = signal<number | null>(null);
  const resolvedSeries = computed<readonly LineChartSeries<T>[]>(() => {
    if (props.series && props.series.length > 0) {
      return props.series;
    }
    return [
      {
        key: "default",
        y: props.y ?? ((d: T) => Number((d as Record<string, unknown>).y ?? 0)),
        tone: props.tone ?? "primary",
        area: props.area,
        curve: props.curve,
        dot: props.dot,
      },
    ];
  });

  const handleHover = (event: { index: number | null }) => {
    hoveredIndex.set(event.index);
    props.onHoverChange?.(event);
  };

  const tooltip = computed(() => {
    const idx = hoveredIndex();
    if (idx === null || !props.renderTooltip) return undefined;
    const datum = props.data[idx];
    if (datum === undefined) return undefined;
    return (
      <View class="rounded-(--radius) border border-border bg-popover px-2.5 py-1.5 shadow-sm">
        {props.renderTooltip(datum, idx)}
      </View>
    );
  });

  return (
    <View testID={props.testID} class={`w-full ${props.showAxes !== false ? "pb-6 pl-10 pr-2 pt-2" : ""} ${props.class ?? ""}`}>
      <Plot
        data={props.data}
        x={props.x}
        y={props.y}
        xScale={props.xScale}
        yScale={props.yScale}
        interactive={props.interactive ?? true}
        accessibilityLabel={props.accessibilityLabel ?? "Line chart"}
        crossLineClass="w-px bg-border"
        dotClass="size-2.5 rounded-full border-2 border-card bg-primary"
        tooltipContent={tooltip()}
        tooltipOffset={6}
        onHoverChange={handleHover}
        class="h-44 w-full"
      >
        <If when={props.showGrid !== false}>
          <Grid ticks={props.yTicks ?? 4} class="stroke-border/60" />
        </If>
        <Each of={resolvedSeries()} key={(s) => s.key}>
          {(seriesItem) => {
            const palette = () => seriesToneClasses[seriesItem().tone ?? props.tone ?? "primary"];
            const curve = () => seriesItem().curve ?? props.curve ?? "natural";
            return (
              <>
                <If when={seriesItem().area}>
                  <Area
                    data={seriesItem().data}
                    x={props.x}
                    y1={seriesItem().y}
                    curve={curve()}
                    hoverDotClass="hidden"
                    class={palette().fill}
                  />
                </If>
                <Line
                  data={seriesItem().data}
                  x={props.x}
                  y={seriesItem().y}
                  curve={curve()}
                  dot={seriesItem().dot}
                  dotClass={`size-2 rounded-full border border-card ${palette().dot}`}
                  hoverDotClass={`size-2.5 rounded-full border-2 border-card ${palette().dot}`}
                  class={`${palette().stroke} stroke-2`}
                />
              </>
            );
          }}
        </Each>
        <If when={props.showAxes !== false}>
          <PlotAxis
            placement="bottom"
            ticks={props.xTicks ?? 5}
            format={props.xFormat}
            labelClass="pt-1.5 font-mono text-(length:--type-xs) tabular-nums text-muted-foreground"
            lineClass="h-px bg-border"
          />
          <PlotAxis
            placement="left"
            ticks={props.yTicks ?? 4}
            format={props.yFormat}
            labelClass="pr-2 font-mono text-(length:--type-xs) tabular-nums text-muted-foreground"
            lineClass="w-px bg-border"
          />
        </If>
      </Plot>
    </View>
  );
}
