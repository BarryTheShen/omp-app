import { chartSize, estimateFigureHeight } from "@omp-app/visuals";
import { useFlashListContext, useLayoutState } from "@shopify/flash-list";
import { createContext, type RefObject, useContext, useMemo, useRef } from "react";
import { View, type ViewInstance } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import FigureDom from "./FigureDom";
import { type FigureReport, figureId, figureRoom, hearFigure } from "./figureHeights";
import { useLookPrefs } from "./lookPrefs";
import { useRowsWidth } from "./panePlace";
import type { ReplyPart } from "./replyParts";
import { widgetTouch } from "./sideSwipeScroll";
import { webLookOf } from "./styleLook";

/** The key of the list's row a figure is drawn in. */
export const RowKeyContext = createContext("");

/** The chat is told that something above what is read grew in one of its rows, and that the list goes along (`useHoldBelow`). */
export const GrewContext = createContext<(row: string, by: number) => void>(() => undefined);

/** The chat's name and buttons float over this much of the list, under the status bar. */
const TOP_BAR = 58;

/**
 * For a part of a row that turns out taller or shorter than the room held for it. Where its top (`place`) is off the
 * screen already (it comes in from above, as the reader goes back), the text under it is what is read, and stays put.
 */
export function useHoldBelow(place: RefObject<ViewInstance | null>): (grows: number) => void {
  const list = useFlashListContext();
  const row = useContext(RowKeyContext);
  const grew = useContext(GrewContext);
  const insets = useSafeAreaInsets();
  return (grows) => {
    const top = place.current?.getBoundingClientRect().top;
    // A list under a page's own bar begins further down.
    const view = list?.getRef()?.getNativeScrollRef() as unknown as ViewInstance | null | undefined;
    const from = Math.max(insets.top + TOP_BAR, view?.getBoundingClientRect().top ?? 0);
    if (grows === 0 || top === undefined || top >= from) return;
    list?.getRef()?.holdBelow(row, grows);
    grew(row, grows);
  };
}

/**
 * A reply's figure or chart in the chat (`FigureDom`): the room it will take is held from the start (an estimate from
 * its source, the chart's proportions) and becomes the web view's own height once it has drawn, so the list does not
 * jump when it appears. A figure drawn before has that height from the start (`figureHeights.ts`). One drawn for the
 * first time may still turn out taller or shorter (`useHoldBelow`).
 */
export function FigureView({
  part,
  streaming,
}: {
  part: Extract<ReplyPart, { kind: "figure" | "chart" }>;
  streaming: boolean;
}) {
  const { style } = useLookPrefs();
  const width = Math.max(200, useRowsWidth() - 32);
  const figure = figureId(part, width);
  // The list lays out again in the same frame.
  const [told, setTold] = useLayoutState<FigureReport | null>(null);
  const place = useRef<ViewInstance>(null);
  const holdBelow = useHoldBelow(place);
  const shownFigure = useRef(figure);
  shownFigure.current = figure;
  const reserved =
    part.kind === "chart"
      ? (() => {
          const size = chartSize(part.chart);
          return Math.round((Math.min(width, size.width) * size.height) / size.width) + 8;
        })()
      : estimateFigureHeight(part.fence.kind, part.fence.body, width);
  const shown = figureRoom(figure, told, streaming, reserved);
  const room = useRef(shown);
  room.current = shown;
  // A touch on a widget is the widget's: the side swipes (chats list, details panel) leave it (`widgetTouch`). The
  // gesture never starts, so the widget's own page keeps every touch; worklets, as the swipes' own.
  const hold = useMemo(
    () =>
      Gesture.Manual()
        .onTouchesDown(() => {
          "worklet";
          widgetTouch.value = true;
        })
        .onTouchesUp((_event, manager) => {
          "worklet";
          widgetTouch.value = false;
          manager.fail();
        }),
    [],
  );
  const drawing = (
    <View ref={place} style={{ height: shown }}>
      <FigureDom
        {...(part.kind === "chart" ? { chart: part.chart } : { fence: part.fence })}
        streaming={streaming}
        look={webLookOf(style)}
        figure={figure}
        onHeight={async (report) => {
          if (!hearFigure(report, shownFigure.current)) return;
          const grows = report.height - room.current;
          room.current = report.height;
          holdBelow(grows);
          setTold(report);
        }}
        dom={{ scrollEnabled: false, containerStyle: { height: shown } }}
      />
    </View>
  );
  return part.kind === "figure" && part.fence.kind === "widget" ? (
    <GestureDetector gesture={hold}>{drawing}</GestureDetector>
  ) : (
    drawing
  );
}
