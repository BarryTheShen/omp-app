/**
 * The widget and the watch (`ios/GlanceRelay.swift`): the app's native side reads what waits on the person from the
 * server itself; `refresh` tells it Workbench changed, so they follow at once while the app is open. Optional: a bundle
 * that runs on an older app without this module does nothing here.
 */
import { requireOptionalNativeModule } from "expo";

interface GlanceModule {
  /** Read the glance again and pass it to the widget and the watch. */
  refresh(): void;
}

const native = requireOptionalNativeModule<GlanceModule>("Glance");

export const Glance = {
  refresh: (): void => native?.refresh(),
};
