import { chartSize, estimateFigureHeight } from "@omp-app/visuals";
import { useMemo, useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import FigureDom from "./FigureDom";
import { type FigureReport, figureId, figureRoom, hearFigure } from "./figureHeights";
import type { ReplyPart } from "./replyParts";
import { widgetTouch } from "./sideSwipeScroll";
import { webLook } from "./theme";

/**
 * A reply's figure or chart in the chat (`FigureDom`): the room it will take is held from the start (an estimate from
 * its source, the chart's proportions) and becomes the web view's own height once it has drawn, so the list does not
 * jump when it appears. A figure drawn before has that height from the start (`figureHeights.ts`).
 */
export function FigureView({
  part,
  streaming,
}: {
  part: Extract<ReplyPart, { kind: "figure" | "chart" }>;
  streaming: boolean;
}) {
  const { width: screen } = useWindowDimensions();
  const width = Math.max(200, screen - 32);
  const figure = figureId(part, width);
  const [told, setTold] = useState<FigureReport | null>(null);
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
    <View style={{ height: shown }}>
      <FigureDom
        {...(part.kind === "chart" ? { chart: part.chart } : { fence: part.fence })}
        streaming={streaming}
        look={webLook()}
        figure={figure}
        onHeight={async (report) => {
          if (hearFigure(report, shownFigure.current)) setTold(report);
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
