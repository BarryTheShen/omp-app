/** A diagnostic (`ios/ScrollProbeModule.swift`): vertical scroll bars shown now away from the screen's right edge. */
import { requireNativeModule } from "expo";

export interface StrayIndicator {
  /** The bar, in the window: x, y, width, height. */
  readonly bar: readonly number[];
  /** Its scroll view, in the window. */
  readonly scroll: readonly number[];
  readonly content: readonly number[];
  readonly offset: readonly number[];
  readonly window: readonly number[];
  /** The scroll view and the views above it: class names, with React Native ids or labels. */
  readonly path: readonly string[];
}

interface ScrollProbeModule {
  strayIndicators(): Promise<StrayIndicator[]>;
}

export const ScrollProbe = requireNativeModule<ScrollProbeModule>("ScrollProbe");
