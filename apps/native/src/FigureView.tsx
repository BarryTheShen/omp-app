import { chartSize, estimateFigureHeight } from "@omp-app/visuals";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import FigureDom from "./FigureDom";
import type { ReplyPart } from "./replyParts";
import { webLook } from "./theme";

/**
 * A reply's figure or chart in the chat (`FigureDom`): the room it will take is held from the start (an estimate from
 * its source, the chart's proportions) and becomes the web view's own height once it has drawn, so the list does not
 * jump when it appears.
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
  const [height, setHeight] = useState<number | null>(null);
  const reserved =
    part.kind === "chart"
      ? (() => {
          const size = chartSize(part.chart);
          return Math.round((Math.min(width, size.width) * size.height) / size.width) + 8;
        })()
      : estimateFigureHeight(part.fence.kind, part.fence.body, width);
  const shown = height ?? reserved;
  return (
    <View style={{ height: shown }}>
      <FigureDom
        {...(part.kind === "chart" ? { chart: part.chart } : { fence: part.fence })}
        streaming={streaming}
        look={webLook()}
        onHeight={async (next) => setHeight(next)}
        dom={{ scrollEnabled: false, containerStyle: { height: shown } }}
      />
    </View>
  );
}
